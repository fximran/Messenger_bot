"use strict";

const MAX_CACHE = 2000;
const CACHE_TTL = 1000 * 60 * 60 * 6; // 6 hours

if (!global.resendMessageCache) global.resendMessageCache = new Map();

console.log("[RESEND EVENT] Loaded resend event handler");

function cleanupCache() {
    const now = Date.now();

    for (const [messageID, data] of global.resendMessageCache.entries()) {
        if (!data || now - data.timestamp > CACHE_TTL) {
            global.resendMessageCache.delete(messageID);
        }
    }

    while (global.resendMessageCache.size > MAX_CACHE) {
        const firstKey = global.resendMessageCache.keys().next().value;
        if (!firstKey) break;
        global.resendMessageCache.delete(firstKey);
    }
}

async function getThreadData(threadID, Threads) {
    try {
        if (global.data && global.data.threadData && global.data.threadData instanceof Map) {
            const data = global.data.threadData.get(String(threadID));
            if (data) return data;
        }
    } catch (_) {}

    try {
        if (Threads && typeof Threads.getData === "function") {
            const threadData = await Threads.getData(threadID);
            return threadData && threadData.data ? threadData.data : {};
        }
    } catch (_) {}

    return {};
}

async function isResendEnabled(threadID, Threads) {
    const data = await getThreadData(threadID, Threads);
    return data && data.resend === true;
}

async function getName(api, Users, userID) {
    try {
        if (Users && typeof Users.getNameUser === "function") {
            return await Users.getNameUser(userID);
        }
    } catch (_) {}

    try {
        const info = await api.getUserInfo(userID);
        return info && info[userID] && info[userID].name ? info[userID].name : userID;
    } catch (_) {
        return userID;
    }
}

function pickOriginalMessageID(event) {
    return String(
        event.messageIDToDelete ||
        event.deletedMessageID ||
        event.unsendMessageID ||
        event.messageID ||
        event.message?.messageID ||
        ""
    );
}

function getAttachmentInfo(attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) return [];

    return attachments.map(att => ({
        type: att.type || att.mercury?.blob_attachment_type || "attachment",
        url:
            att.url ||
            att.previewUrl ||
            att.largePreviewUrl ||
            att.thumbnailUrl ||
            att.playableUrl ||
            att.mercury?.url ||
            att.mercury?.preview_url ||
            ""
    })).filter(a => a.type || a.url);
}

module.exports.config = {
    name: "resend",
    version: "1.0.1",
    hasPermssion: 0,
    credits: "Custom",
    description: "Resend deleted/unsent messages when /resend is enabled",
    eventType: ["message", "message_reply", "message_unsend"]
};

module.exports.run = async function ({ api, event, Threads, Users }) {
    try {
        if (!event || !event.threadID) return;

        const type = event.type || event.logMessageType;
        const threadID = String(event.threadID);

        cleanupCache();

        // Cache all normal messages. We check /resend on/off only when unsend happens.
        // This avoids cache failing when threadData is not updated in global map yet.
        if (type === "message" || type === "message_reply") {
            if (!event.messageID || !event.senderID) return;

            try {
                if (String(event.senderID) === String(api.getCurrentUserID())) return;
            } catch (_) {}

            const body = event.body || "";
            const attachments = getAttachmentInfo(event.attachments || []);

            if (!body && attachments.length === 0) return;

            global.resendMessageCache.set(String(event.messageID), {
                messageID: String(event.messageID),
                threadID,
                senderID: String(event.senderID),
                body,
                attachments,
                timestamp: Date.now()
            });

            return;
        }

        if (type === "message_unsend") {
            console.log("[RESEND EVENT] message_unsend received:", JSON.stringify({
                threadID: event.threadID,
                senderID: event.senderID,
                messageID: event.messageID,
                messageIDToDelete: event.messageIDToDelete,
                deletedMessageID: event.deletedMessageID,
                unsendMessageID: event.unsendMessageID,
                keys: Object.keys(event)
            }));

            const enabled = await isResendEnabled(threadID, Threads);
            if (!enabled) {
                console.log("[RESEND EVENT] Resend is OFF for thread:", threadID);
                return;
            }

            const messageID = pickOriginalMessageID(event);
            if (!messageID) {
                console.log("[RESEND EVENT] No original message ID found");
                return;
            }

            const cached = global.resendMessageCache.get(messageID);
            if (!cached) {
                console.log("[RESEND EVENT] Cache miss for messageID:", messageID);
                console.log("[RESEND EVENT] Cache size:", global.resendMessageCache.size);
                return;
            }

            const senderName = await getName(api, Users, cached.senderID);

            let msg = "📨 RESEND MESSAGE\n";
            msg += "━━━━━━━━━━━━━━━━━━━━\n";
            msg += `👤 Sender: ${senderName}\n`;
            msg += `🆔 UID: ${cached.senderID}\n\n`;

            if (cached.body) {
                msg += `💬 Message:\n${cached.body}\n`;
            } else {
                msg += "💬 Message: [No text]\n";
            }

            if (cached.attachments && cached.attachments.length > 0) {
                msg += "\n📎 Attachments:\n";
                cached.attachments.forEach((att, i) => {
                    msg += `${i + 1}. ${att.type || "attachment"}`;
                    if (att.url) msg += `: ${att.url}`;
                    msg += "\n";
                });
            }

            api.sendMessage(msg, threadID, () => {
                global.resendMessageCache.delete(messageID);
            });
        }
    } catch (err) {
        console.error("[RESEND EVENT ERROR]", err);
    }
};