use serde_json::{Value, json};

use super::*;

fn run(db: &Db, name: &str, options: &Value) -> Result<&'static str> {
    let command = serde_json::from_value(json!({
        "id": "1", "type": 1, "name": name, "options": options,
    }))?;
    run_command(db, Some(Id::new(1)), &command)
}

fn options(channel: &str, language: &str) -> Value {
    json!([
        { "type": 7, "name": "channel", "value": channel },
        { "type": 3, "name": "language", "value": language },
    ])
}

#[test]
fn subscribes_and_unsubscribes() -> Result<()> {
    let db = Db::open(":memory:")?;
    assert_eq!(
        run(&db, "subscribe", &options("10", "ENGLISH"))?,
        "Setup complete! 🥳"
    );
    assert_eq!(
        run(&db, "subscribe", &options("11", "CZECH"))?,
        "Setup complete! 🥳"
    );
    assert_eq!(
        run(&db, "unsubscribe", &json!([]))?,
        "We are sad to see you go 😔"
    );
    assert_eq!(
        run(&db, "unsubscribe", &json!([]))?,
        "You are not subscribed to the news 🤔"
    );
    Ok(())
}

#[test]
fn refuses_an_unknown_language() -> Result<()> {
    let db = Db::open(":memory:")?;
    assert!(run(&db, "subscribe", &options("10", "KLINGON")).is_err());
    assert!(!db.unsubscribe(Id::new(1))?);
    Ok(())
}
