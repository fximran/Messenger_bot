"use strict";

const MAX_CACHE = 1000;
const CACHE_TTL = 1000 * 60 * 60 * 6; // 6 hours

if (!global.resendMessageCache) global.resendMessageCache = new Map();

function getThreadData(threadID) {
    try {
        if (global.data && global.data.threadData && global.data.threadData instanceof Map) {
            return global.data.threadData.get(String(threadID)) || {};
        }
    } catch (_) {}

    return {};
}

function isResendEnabled(threadID) {
    const data = getThreadData(threadID);
    return data && data.resend === true;
}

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

module.exports.config = {
    name: "resend",
    version: "1.0.0",
    hasPermssion: 0,
    credits: "Custom",
    description: "Resend deleted/unsent messages when /resend is enabled",
    eventType: ["message", "message_reply", "message_unsend"]
};

module.exports.run = async function ({ api, event, Users }) {
    try {
        if (!event || !event.threadID) return;

        const threadID = String(event.threadID);
        const type = event.type || event.logMessageType;

        cleanupCache();

        if (type === "message" || type === "message_reply") {
            if (!isResendEnabled(threadID)) return;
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
            if (!isResendEnabled(threadID)) return;

            const messageID = String(
                event.messageID ||
                event.messageIDToDelete ||
                event.deletedMessageID ||
                ""
            );

            if (!messageID) return;

            const cached = global.resendMessageCache.get(messageID);
            if (!cached) return;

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
        console.error("[Resend Event Error]", err);
    }
};