use anyhow::Result;
use chrono::{DateTime, Utc};
use serde::Deserialize;

use crate::db::Article;

pub const URL: &str =
    "https://cms.zaonce.net/en-GB/jsonapi/node/galnet_article?sort=-created&page%5Blimit%5D=10";

#[derive(Deserialize)]
struct Response {
    data: Vec<Node>,
}

#[derive(Deserialize)]
struct Node {
    attributes: Attributes,
}

#[derive(Deserialize)]
struct Attributes {
    title: String,
    published_at: DateTime<Utc>,
    field_galnet_guid: String,
    field_galnet_image: Option<String>,
    body: Body,
}

#[derive(Deserialize)]
struct Body {
    value: String,
}

pub async fn fetch_articles(http: &reqwest::Client, url: &str) -> Result<Vec<Article>> {
    let response: Response = http
        .get(url)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let articles = response.data.into_iter().map(|node| {
        let attributes = node.attributes;
        Article {
            galnet_id: attributes.field_galnet_guid,
            published_at: attributes.published_at.timestamp(),
            title: attributes.title,
            content: attributes.body.value,
            image_name: attributes.field_galnet_image,
        }
    });
    Ok(articles.collect())
}
