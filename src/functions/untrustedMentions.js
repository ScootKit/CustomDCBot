/**
 * Mention safety for messages that repeat text from members.
 * @module untrustedMentions
 */
const USER_MENTION = /<@!?(?<id>\d{17,20})>/g;
const ROLE_MENTION = /<@&(?<id>\d{17,20})>/g;
const MASS_MENTION = /@(?:everyone|here)/;
const MAX_LISTED = 100;

/**
 * @param {Object} payload Message options
 * @returns {String} The text of the parts that can ping: the content and the components
 */
function pingableText(payload) {
    try {
        return JSON.stringify([payload.content ?? null, payload.components ?? null]);
    } catch {
        return '';
    }
}

/**
 * @param {String} text Rendered text
 * @param {String} trusted The same message rendered without the untrusted text
 * @param {RegExp} pattern Mention pattern with the id as the `id` group
 * @returns {String[]} The distinct ids mentioned in both texts, at most 100
 */
function sharedIds(text, trusted, pattern) {
    const ids = (t) => new Set([...t.matchAll(pattern)].map((m) => m.groups.id));
    const ok = ids(trusted);
    return [...ids(text)].filter((id) => ok.has(id)).slice(0, MAX_LISTED);
}

/**
 * The allowed mentions of a message that repeats untrusted text: only mentions that the same message rendered without
 * that text also has.
 * @param {Object} payload Rendered message options
 * @param {Object} clean The same message rendered with the untrusted values left empty
 * @param {Object} [client] Client whose `config.disableEveryoneProtection` decides whether @everyone/@here may ping
 * @returns {{parse: String[], users: String[], roles: String[]}} The allowed mentions
 */
function untrustedTextMentions(payload, clean, client) {
    const text = pingableText(payload);
    const trusted = pingableText(clean);
    const everyone = client?.config?.disableEveryoneProtection === true;
    return {
        parse: everyone && MASS_MENTION.test(trusted) && MASS_MENTION.test(text) ? ['everyone'] : [],
        users: sharedIds(text, trusted, USER_MENTION),
        roles: sharedIds(text, trusted, ROLE_MENTION)
    };
}

module.exports = {untrustedTextMentions};
