const { DISCORD_APPLICATION_ID, DISCORD_GUILD_ID, DISCORD_BOT_TOKEN } = process.env;
if (!DISCORD_APPLICATION_ID || !DISCORD_GUILD_ID || !DISCORD_BOT_TOKEN) {
  throw new Error("Set DISCORD_APPLICATION_ID, DISCORD_GUILD_ID and DISCORD_BOT_TOKEN in .env.");
}

const commands = [
  {
    name: "notice",
    description: "Publish a railway notice from text or a .txt attachment",
    options: [
      { type: 11, name: "file", description: "UTF-8 railway bulletin (up to 32 KB)", file_types: [".txt"] },
      { type: 3, name: "source", description: "Link to the original post for the file", max_length: 500 },
    ],
  },
  {
    name: "withdraw",
    description: "Remove a notice from the public feed",
    options: [
      { type: 3, name: "id", description: "Notice ID from the link after ?id=", required: true },
    ],
  },
];

for (const command of commands) {
  const url = "https://discord.com/api/v10/applications/" + DISCORD_APPLICATION_ID +
    "/guilds/" + DISCORD_GUILD_ID + "/commands";
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bot " + DISCORD_BOT_TOKEN,
    },
    body: JSON.stringify(command),
  });
  if (!response.ok) throw new Error("Failed to register /" + command.name + " (HTTP " + response.status + ")");
  console.log("Registered /" + command.name);
}
