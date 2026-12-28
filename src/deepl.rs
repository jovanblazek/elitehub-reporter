use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::db::Article;

pub struct DeepL {
    pub url: String,
    pub key: String,
}

#[derive(Serialize)]
struct Request<'a> {
    text: [&'a str; 2],
    source_lang: &'a str,
    target_lang: &'a str,
}

#[derive(Deserialize)]
struct Response {
    translations: Vec<Translation>,
}

#[derive(Deserialize)]
struct Translation {
    text: String,
}

impl DeepL {
    pub fn new(key: String) -> Self {
        // Free-plan keys end with ":fx" and use a separate host
        let host = if key.ends_with(":fx") {
            "api-free.deepl.com"
        } else {
            "api.deepl.com"
        };
        Self {
            url: format!("https://{host}/v2/translate"),
            key,
        }
    }

    pub async fn to_czech(&self, http: &reqwest::Client, article: &Article) -> Result<Article> {
        let response: Response = http
            .post(&self.url)
            .header("Authorization", format!("DeepL-Auth-Key {}", self.key))
            .json(&Request {
                text: [&article.title, &article.content],
                source_lang: "EN",
                target_lang: "CS",
            })
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let [title, content] = <[Translation; 2]>::try_from(response.translations)
            .ok()
            .context("DeepL returned an unexpected number of translations")?;
        Ok(Article {
            title: title.text,
            content: content.text,
            ..article.clone()
        })
    }
}
