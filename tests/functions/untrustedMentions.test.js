const {untrustedTextMentions} = require('../../src/functions/untrustedMentions');

const USER = '123456789012345678';
const OTHER = '223456789012345678';
const ROLE = '323456789012345678';
const payload = (content) => ({content, components: null});

describe('untrustedTextMentions', () => {
    test('keeps mentions of the trusted part and drops those of the untrusted text', () => {
        const result = untrustedTextMentions(
            payload(`<@${USER}> said <@${OTHER}> <@&${ROLE}>`),
            payload(`<@${USER}> said  `),
            {config: {}}
        );
        expect(result).toEqual({parse: [], users: [USER], roles: []});
    });

    test('allows @everyone only when protection is off and the template has it', () => {
        const text = payload('@everyone hi');
        expect(untrustedTextMentions(text, text, {config: {disableEveryoneProtection: true}}).parse).toEqual(['everyone']);
        expect(untrustedTextMentions(text, text, {config: {}}).parse).toEqual([]);
        expect(untrustedTextMentions(text, payload('hi'), {config: {disableEveryoneProtection: true}}).parse).toEqual([]);
    });

    test('survives unserializable payloads and a missing client', () => {
        const circular = {};
        circular.self = circular;
        expect(untrustedTextMentions({components: circular}, payload(''))).toEqual({parse: [], users: [], roles: []});
    });

    test('caps the lists at 100 ids', () => {
        const ids = Array.from({length: 120}, (_, i) => `<@${100000000000000000n + BigInt(i)}>`).join(' ');
        expect(untrustedTextMentions(payload(ids), payload(ids)).users).toHaveLength(100);
    });
});
