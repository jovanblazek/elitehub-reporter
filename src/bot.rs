use anyhow::{Result, bail};
use tracing::{error, info, warn};
use twilight_gateway::{
    ConfigBuilder, Event, EventTypeFlags, Intents, Shard, ShardId, StreamExt as _,
};
use twilight_http::Client;
use twilight_model::{
    application::{
        command::{Command, CommandType},
        interaction::{
            Interaction, InteractionContextType, InteractionData,
            application_command::{CommandData, CommandOptionValue},
        },
    },
    channel::message::MessageFlags,
    gateway::{
        payload::outgoing::update_presence::UpdatePresencePayload,
        presence::{ActivityType, MinimalActivity, Status},
    },
    guild::Permissions,
    id::{Id, marker::GuildMarker},
};
use twilight_util::builder::{
    command::{ChannelBuilder, CommandBuilder, StringBuilder},
    interaction_response::ChannelMessageBuilder,
};

use crate::db::{Db, Language};

const EVENTS: EventTypeFlags = EventTypeFlags::READY
    .union(EventTypeFlags::INTERACTION_CREATE)
    .union(EventTypeFlags::GUILD_DELETE);

pub async fn register_commands(discord: &Client) -> Result<()> {
    let application = discord.current_user_application().await?.model().await?;
    discord
        .interaction(application.id)
        .set_global_commands(&commands())
        .await?;
    Ok(())
}

/// Listens to Discord until the connection is closed for good.
pub async fn run(token: String, discord: &Client, db: &Db) -> Result<()> {
    let activity = MinimalActivity {
        kind: ActivityType::Watching,
        name: "Galnet".to_owned(),
        url: None,
    };
    let presence = UpdatePresencePayload::new([activity.into()], false, None, Status::Online)?;
    let config = ConfigBuilder::new(token, Intents::GUILDS)
        .presence(presence)
        .build();
    let mut shard = Shard::with_config(ShardId::ONE, config);

    while let Some(event) = shard.next_event(EVENTS).await {
        match event {
            Ok(Event::Ready(_)) => info!("Bot is ready"),
            Ok(Event::InteractionCreate(interaction)) => {
                if let Err(error) = respond(discord, db, &interaction).await {
                    error!("Responding to a command failed: {error:#}");
                }
            }
            // Servers are also reported as unavailable during Discord outages
            Ok(Event::GuildDelete(guild)) if guild.unavailable != Some(true) => {
                info!("Left server {}", guild.id);
                db.unsubscribe(guild.id)?;
            }
            Ok(_) => {}
            Err(error) => warn!("Gateway error: {error}"),
        }
    }
    bail!("Discord closed the connection, is BOT_TOKEN valid?")
}

async fn respond(discord: &Client, db: &Db, interaction: &Interaction) -> Result<()> {
    let Some(InteractionData::ApplicationCommand(command)) = &interaction.data else {
        return Ok(());
    };
    let reply = run_command(db, interaction.guild_id, command).unwrap_or_else(|error| {
        error!("Command {} failed: {error:#}", command.name);
        "Something went wrong 😔"
    });
    let response = ChannelMessageBuilder::new()
        .content(reply)
        .flags(MessageFlags::EPHEMERAL)
        .build();
    discord
        .interaction(interaction.application_id)
        .create_response(interaction.id, &interaction.token, &response)
        .await?;
    Ok(())
}

fn run_command(
    db: &Db,
    guild_id: Option<Id<GuildMarker>>,
    command: &CommandData,
) -> Result<&'static str> {
    let Some(guild_id) = guild_id else {
        bail!("not used in a server");
    };
    match command.name.as_str() {
        "subscribe" => {
            let mut channel_id = None;
            let mut language = None;
            for option in &command.options {
                match &option.value {
                    CommandOptionValue::Channel(id) => channel_id = Some(*id),
                    CommandOptionValue::String(value) => {
                        language = Language::ALL.into_iter().find(|l| l.as_str() == value);
                    }
                    _ => {}
                }
            }
            let (Some(channel_id), Some(language)) = (channel_id, language) else {
                bail!("invalid options {:?}", command.options);
            };
            db.subscribe(guild_id, channel_id, language)?;
            Ok("Setup complete! 🥳")
        }
        "unsubscribe" if db.unsubscribe(guild_id)? => Ok("We are sad to see you go 😔"),
        "unsubscribe" => Ok("You are not subscribed to the news 🤔"),
        _ => bail!("unknown command"),
    }
}

fn commands() -> [Command; 2] {
    let admin_command = |name, description| {
        CommandBuilder::new(name, description, CommandType::ChatInput)
            .contexts([InteractionContextType::Guild])
            .default_member_permissions(Permissions::ADMINISTRATOR)
    };
    let languages = Language::ALL.map(|language| (language.as_str(), language.as_str()));
    [
        admin_command("subscribe", "Subscribe to the Galnet news")
            .option(
                ChannelBuilder::new("channel", "The channel to send the news to").required(true),
            )
            .option(
                StringBuilder::new("language", "Language")
                    .required(true)
                    .choices(languages),
            )
            .build(),
        admin_command("unsubscribe", "Unsubscribe from the Galnet news").build(),
    ]
}

#[cfg(test)]
mod tests;
