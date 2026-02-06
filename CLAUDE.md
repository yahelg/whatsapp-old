# Project Rules

## Workflow
- Commit changes after making modifications

## Critical: Message Handling Pattern

**DO NOT skip all `fromMe` messages** - this breaks functionality because the user and bot share the same WhatsApp account (user sends from phone, bot receives those as `fromMe: true`).

Instead, use the `recentBotReplies` Set pattern:
1. Before sending a bot reply, add it to `recentBotReplies`
2. When receiving a message, check if `recentBotReplies.has(message.body)` - if so, skip it
3. Clean up entries with `setTimeout(() => recentBotReplies.delete(msg), 10000)`

Also wrap `getContact()` in try/catch - it crashes on `lid@` format IDs for outgoing messages:
```javascript
let senderName = 'Unknown';
try {
    const contact = await message.getContact();
    senderName = contact.pushname || contact.name || 'Unknown';
} catch (err) {
    console.log(`[DEBUG] getContact failed: ${err.message}`);
}
```
