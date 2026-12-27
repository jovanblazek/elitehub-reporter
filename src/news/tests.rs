use serde_json::{Value, json};
use twilight_model::id::Id;
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{method, path},
};

use super::*;

struct Fixture {
    server: MockServer,
    db: Db,
    discord: Client,
}

impl Fixture {
    async fn new() -> Self {
        let server = MockServer::start().await;
        let discord = Client::builder()
            .token("token".to_owned())
            .proxy(server.address().to_string(), true)
            .ratelimiter(None)
            .build();
        Self {
            server,
            db: Db::open(":memory:").unwrap(),
            discord,
        }
    }

    fn news(&self) -> News<'_> {
        News {
            db: &self.db,
            discord: &self.discord,
            http: reqwest::Client::new(),
            galnet_url: format!("{}/galnet", self.server.uri()),
            deepl: Some(DeepL {
                url: format!("{}/deepl", self.server.uri()),
                key: String::new(),
            }),
        }
    }

    fn subscribe(&self, guild_id: u64, language: Language) {
        // Server 1 uses channel 101 and so on
        self.db
            .subscribe(Id::new(guild_id), Id::new(guild_id + 100), language)
            .unwrap();
    }

    async fn mock(&self, verb: &str, url: &str, status: u16, body: Value) {
        Mock::given(method(verb))
            .and(path(url))
            .respond_with(ResponseTemplate::new(status).set_body_json(body))
            .mount(&self.server)
            .await;
    }

    async fn mock_channel(&self, guild_id: u64, status: u16, body: Value) {
        let url = format!("/api/v10/channels/{}/messages", guild_id + 100);
        self.mock("POST", &url, status, body).await;
    }

    async fn mock_galnet(&self, ids: &[&str], published_at: &str) {
        let data: Vec<_> = ids
            .iter()
            .map(|id| {
                json!({ "attributes": {
                    "title": format!("Title {id}"),
                    "published_at": published_at,
                    "field_galnet_guid": id,
                    "field_galnet_image": null,
                    "body": { "value": "Body" },
                } })
            })
            .collect();
        self.mock("GET", "/galnet", 200, json!({ "data": data }))
            .await;
    }

    async fn mock_deepl(&self) {
        let body = json!({ "translations": [{ "text": "Titulek" }, { "text": "Text" }] });
        self.mock("POST", "/deepl", 200, body).await;
    }

    fn pending(&self) -> Vec<(u64, String)> {
        let deliveries = self.db.pending_deliveries().unwrap();
        deliveries
            .into_iter()
            .map(|d| (d.guild_id.get(), d.article.title))
            .collect()
    }

    /// Queues one article for the subscribed servers.
    fn queue_article(&self) {
        let article = Article {
            galnet_id: "a".to_owned(),
            published_at: 0,
            title: "Title".to_owned(),
            content: "Body".to_owned(),
            image_name: Some("Image".to_owned()),
        };
        self.db
            .save_article([(Language::English, &article), (Language::Czech, &article)])
            .unwrap();
    }
}

fn now() -> String {
    Utc::now().to_rfc3339()
}

#[tokio::test]
async fn schedules_each_article_once_in_the_language_of_the_server() {
    let fixture = Fixture::new().await;
    fixture.subscribe(1, Language::English);
    fixture.subscribe(2, Language::Czech);
    // Same timestamp: the old bot could repost one of these
    fixture.mock_galnet(&["a", "b"], &now()).await;
    fixture.mock_deepl().await;

    fixture.news().save_new_articles().await.unwrap();
    fixture.news().save_new_articles().await.unwrap();

    let mut pending = fixture.pending();
    pending.sort();
    let expected = [
        (1, "Title a"),
        (1, "Title b"),
        (2, "Titulek"),
        (2, "Titulek"),
    ];
    assert_eq!(pending, expected.map(|(id, title)| (id, title.to_owned())));
}

#[tokio::test]
async fn ignores_old_articles_it_has_never_seen() {
    let fixture = Fixture::new().await;
    fixture.subscribe(1, Language::English);
    fixture
        .mock_galnet(&["a"], "2020-01-01T00:00:00+00:00")
        .await;
    fixture.news().save_new_articles().await.unwrap();
    assert_eq!(fixture.pending(), []);
}

#[tokio::test]
async fn falls_back_to_english_when_deepl_fails() {
    let fixture = Fixture::new().await;
    fixture.subscribe(1, Language::Czech);
    fixture.mock_galnet(&["a"], &now()).await;
    fixture.mock("POST", "/deepl", 456, json!({})).await;
    fixture.news().save_new_articles().await.unwrap();
    assert_eq!(fixture.pending(), [(1, "Title a".to_owned())]);
}

#[tokio::test]
async fn retries_only_the_server_that_failed() {
    let fixture = Fixture::new().await;
    for guild_id in 1..=3 {
        fixture.subscribe(guild_id, Language::English);
    }
    fixture.queue_article();
    fixture.mock_channel(1, 200, json!({})).await;
    fixture.mock_channel(2, 502, json!({})).await;
    fixture.mock_channel(3, 200, json!({})).await;

    assert!(!fixture.news().deliver().await.unwrap());
    assert_eq!(fixture.pending(), [(2, "Title".to_owned())]);
}

/// Delivers to one server that gets this error. Returns whether the delivery is kept for a
/// retry, and whether the server is still subscribed.
async fn deliver_with_error(status: u16, body: Value) -> (bool, bool) {
    let fixture = Fixture::new().await;
    fixture.subscribe(1, Language::English);
    fixture.queue_article();
    fixture.mock_channel(1, status, body).await;

    let all_sent = fixture.news().deliver().await.unwrap();
    let kept = !fixture.pending().is_empty();
    assert_eq!(kept, !all_sent);
    (kept, fixture.db.unsubscribe(Id::new(1)).unwrap())
}

#[tokio::test]
async fn handles_discord_errors() {
    let error = |code: u64| json!({ "code": code, "message": "" });
    // The channel is gone, or hidden from the bot
    assert_eq!(deliver_with_error(404, error(10003)).await, (false, false));
    assert_eq!(deliver_with_error(403, error(50001)).await, (false, false));
    // Only the permission to post is missing
    assert_eq!(deliver_with_error(403, error(50013)).await, (false, true));
    // Wrong token
    assert_eq!(deliver_with_error(401, error(0)).await, (true, true));
    // An error page of a proxy in front of Discord
    assert_eq!(
        deliver_with_error(403, json!("blocked")).await,
        (true, true)
    );
}

#[test]
fn keeps_embeds_within_discord_limits() {
    let embed = create_embed(&Article {
        galnet_id: "a".to_owned(),
        published_at: 0,
        title: "ž".repeat(300),
        content: "ž".repeat(5000),
        image_name: None,
    })
    .unwrap();
    assert_eq!(embed.title.unwrap().chars().count(), 256);
    assert_eq!(embed.description.unwrap().chars().count(), 4096);
}
