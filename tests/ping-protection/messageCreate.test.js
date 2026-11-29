/*
 * Tests for ping-protection's messageCreate handler.
 *
 * Covers the guard chain (botReady, guild match, bots, whitelisted channel,
 * ignored users/roles), protected-target detection (protected user vs protected
 * role mention, protectAllUsersWithProtectedRole), the reply-ping allowance, the
 * self-ping "Ignored" short circuit, and the warn + processPing dispatch for a
 * genuine protected ping.
 */
const mockProcessPing = jest.fn().mockResolvedValue();
const mockSendWarning = jest.fn().mockResolvedValue();
const mockDeterminePingType = jest.fn(() => 'MENTION');
const mockIsWhitelisted = jest.fn(() => false);
const mockIsToggledOff = jest.fn(() => false);
jest.mock('../../modules/ping-protection/core/moderation', () => ({
    processPing: (...a) => mockProcessPing(...a),
    sendPingWarning: (...a) => mockSendWarning(...a)
}));
jest.mock('../../modules/ping-protection/core/localHelpers', () => ({
    isWhitelistedChannel: (...a) => mockIsWhitelisted(...a),
    determinePingType: (...a) => mockDeterminePingType(...a)
}));
jest.mock('../../modules/ping-protection/core/toggle', () => ({
    isProtectionToggledOff: (...a) => mockIsToggledOff(...a)
}));

const handler = require('../../modules/ping-protection/events/messageCreate');

function makeCollection(items) {
    const map = new Map(items.map(i => [i.id, i]));
    return {
        size: map.size,
        get: (id) => map.get(id),
        forEach: (cb) => map.forEach(cb),
        some: (fn) => [...map.values()].some(fn),
        find: (fn) => [...map.values()].find(fn)
    };
}

function makeConfig(over = {}) {
    return {
        ignoredUsers: [],
        ignoredRoles: [],
        protectedRoles: [],
        protectedUsers: [],
        protectAllUsersWithProtectedRole: false,
        allowReplyPings: false,
        selfPingConfiguration: 'Off',
        selfPingEasterEgg: false,
        botPingEasterEgg: false,
        ...over
    };
}

function makeClient(config) {
    return {
        botReadyAt: Date.now(),
        guildID: 'g1',
        configurations: {'ping-protection': {configuration: config}}
    };
}

function makeMessage({
    authorId = 'pinger',
    bot = false,
    users = [],
    roles = [],
    repliedUser = null,
    members = [],
    content = '',
    memberRoles = []
} = {}) {
    const memberCollection = makeCollection(members);
    return {
        guild: {
            id: 'g1',
            members: {fetch: jest.fn().mockResolvedValue({id: authorId})}
        },
        author: {
            id: authorId,
            bot
        },
        url: 'http://msg',
        content,
        channel: {
            id: 'c1',
            send: jest.fn()
        },
        member: {roles: {cache: makeCollection(memberRoles)}},
        mentions: {
            roles: makeCollection(roles),
            users: makeCollection(users),
            members: memberCollection,
            repliedUser
        },
        reply: jest.fn().mockResolvedValue()
    };
}

beforeEach(() => {
    mockProcessPing.mockClear();
    mockSendWarning.mockClear();
    mockIsWhitelisted.mockClear();
    mockDeterminePingType.mockClear();
    mockIsWhitelisted.mockReturnValue(false);
});

describe('guards', () => {
    test('ignores messages before botReady', async () => {
        const client = makeClient(makeConfig());
        delete client.botReadyAt;
        await handler.run(client, makeMessage());
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('ignores messages from other guilds', async () => {
        const client = makeClient(makeConfig());
        const msg = makeMessage();
        msg.guild.id = 'other';
        await handler.run(client, msg);
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('ignores bot authors', async () => {
        const client = makeClient(makeConfig({protectedUsers: ['victim']}));
        await handler.run(client, makeMessage({
            bot: true,
            users: [{id: 'victim'}]
        }));
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('ignores whitelisted channels', async () => {
        mockIsWhitelisted.mockReturnValue(true);
        const client = makeClient(makeConfig({protectedUsers: ['victim']}));
        await handler.run(client, makeMessage({users: [{id: 'victim'}]}));
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('ignores configured ignored users', async () => {
        const client = makeClient(makeConfig({
            ignoredUsers: ['pinger'],
            protectedUsers: ['victim']
        }));
        await handler.run(client, makeMessage({users: [{id: 'victim'}]}));
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('ignores authors holding an ignored role', async () => {
        const client = makeClient(makeConfig({
            ignoredRoles: ['roleI'],
            protectedUsers: ['victim']
        }));
        await handler.run(client, makeMessage({
            users: [{id: 'victim'}],
            memberRoles: [{id: 'roleI'}]
        }));
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('does nothing when no protected entity was pinged', async () => {
        const client = makeClient(makeConfig({protectedUsers: ['victim']}));
        await handler.run(client, makeMessage({users: [{id: 'random'}]}));
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('ignores mentions when targeted user has toggled protection off', async () => {
        mockIsToggledOff.mockResolvedValue(true);
        const client = makeClient(makeConfig({
            protectedUsers: ['victim'],
            allowProtectionToggle: true
        }));
        const victimUser = {id: 'victim', username: 'Victim'};
        const msg = makeMessage({users: [victimUser]});
        await handler.run(client, msg);
        expect(mockSendWarning).not.toHaveBeenCalled();
        expect(mockProcessPing).not.toHaveBeenCalled();
    });
});

describe('protected ping dispatch', () => {
    test('warns and processes a protected-user ping', async () => {
        const client = makeClient(makeConfig({protectedUsers: ['victim']}));
        const victimUser = {
            id: 'victim',
            username: 'Victim'
        };
        const msg = makeMessage({users: [victimUser]});
        await handler.run(client, msg);
        expect(mockSendWarning).toHaveBeenCalledWith(client, msg, victimUser, expect.any(Object));
        expect(mockProcessPing).toHaveBeenCalledWith(
            client, 'pinger', 'victim', false, 'http://msg', msg.channel, msg.member, 'MENTION'
        );
    });

    test('treats a protected-role mention as isRole=true', async () => {
        const client = makeClient(makeConfig({protectedRoles: ['roleP']}));
        const role = {id: 'roleP'}; // no username -> role
        const msg = makeMessage({roles: [role]});
        await handler.run(client, msg);
        expect(mockProcessPing).toHaveBeenCalledWith(
            client, 'pinger', 'roleP', true, 'http://msg', msg.channel, msg.member, 'MENTION'
        );
    });

    test('protectAllUsersWithProtectedRole catches a member with a protected role', async () => {
        const client = makeClient(makeConfig({
            protectAllUsersWithProtectedRole: true,
            protectedRoles: ['roleP']
        }));
        const victimUser = {
            id: 'victim',
            username: 'V'
        };
        const victimMember = {roles: {cache: makeCollection([{id: 'roleP'}])}};
        const msg = makeMessage({
            users: [victimUser],
            members: [{id: 'victim', ...victimMember}]
        });
        await handler.run(client, msg);
        expect(mockProcessPing).toHaveBeenCalled();
    });
});

describe('self-ping', () => {
    test('does nothing when selfPingConfiguration is Ignored and easter egg is disabled', async () => {
        const client = makeClient(makeConfig({
            protectedUsers: ['pinger'],
            selfPingConfiguration: 'Ignored',
            selfPingEasterEgg: false
        }));
        const msg = makeMessage({
            authorId: 'pinger',
            users: [{
                id: 'pinger',
                username: 'Me'
            }]
        });
        await handler.run(client, msg);
        expect(msg.reply).not.toHaveBeenCalled();
        expect(mockSendWarning).not.toHaveBeenCalled();
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('punishes when selfPingConfiguration is "Get punished like normal members" and easter egg is disabled', async () => {
        const client = makeClient(makeConfig({
            protectedUsers: ['pinger'],
            selfPingConfiguration: 'Get punished like normal members',
            selfPingEasterEgg: false
        }));
        const msg = makeMessage({
            authorId: 'pinger',
            users: [{
                id: 'pinger',
                username: 'Me'
            }]
        });
        await handler.run(client, msg);
        expect(mockSendWarning).toHaveBeenCalled();
        expect(mockProcessPing).toHaveBeenCalled();
    });

    test('replies with an easter egg when selfPingEasterEgg is true regardless of selfPingConfiguration', async () => {
        const client = makeClient(makeConfig({
            protectedUsers: ['pinger'],
            selfPingConfiguration: 'Get punished like normal members',
            selfPingEasterEgg: true
        }));
        const msg = makeMessage({
            authorId: 'pinger',
            users: [{
                id: 'pinger',
                username: 'Me'
            }]
        });
        await handler.run(client, msg);
        expect(msg.reply).toHaveBeenCalled();
        expect(mockSendWarning).not.toHaveBeenCalled();
        expect(mockProcessPing).not.toHaveBeenCalled();
    });
});

describe('bot ping easter egg', () => {
    test('replies with an easter egg when a user pings the bot and botPingEasterEgg is true', async () => {
        const client = makeClient(makeConfig({botPingEasterEgg: true}));
        client.user = {id: 'botId'};
        const msg = makeMessage({
            authorId: 'regularUser',
            users: [{
                id: 'botId',
                username: 'SecurityBot'
            }],
            content: 'hello <@botId>'
        });
        await handler.run(client, msg);
        expect(msg.reply).toHaveBeenCalled();
        const repliedContent = msg.reply.mock.calls[0][0].content;
        expect([
            'ping-protection.meme-bot-ping-1',
            'ping-protection.meme-bot-ping-2',
            'ping-protection.meme-bot-ping-3'
        ]).toContain(repliedContent);
        expect(mockProcessPing).not.toHaveBeenCalled();
        expect(mockSendWarning).not.toHaveBeenCalled();
    });

    test('does not reply with an easter egg when botPingEasterEgg is false', async () => {
        const client = makeClient(makeConfig({botPingEasterEgg: false}));
        client.user = {id: 'botId'};
        const msg = makeMessage({
            authorId: 'regularUser',
            users: [{
                id: 'botId',
                username: 'SecurityBot'
            }],
            content: 'hello <@botId>'
        });
        await handler.run(client, msg);
        expect(msg.reply).not.toHaveBeenCalled();
    });

    test('ignores automatic reply without manual ping when allowReplyPings is true', async () => {
        const client = makeClient(makeConfig({
            allowReplyPings: true,
            botPingEasterEgg: true
        }));
        client.user = {id: 'botId'};
        const msg = makeMessage({
            authorId: 'regularUser',
            users: [{
                id: 'botId',
                username: 'SecurityBot'
            }],
            repliedUser: {id: 'botId'},
            content: 'just replying without manual mention'
        });
        await handler.run(client, msg);
        expect(msg.reply).not.toHaveBeenCalled();
    });

    test('processes manual protected ping when replying to the bot with allowReplyPings enabled', async () => {
        const client = makeClient(makeConfig({
            allowReplyPings: true,
            botPingEasterEgg: true,
            protectedUsers: ['victim']
        }));
        client.user = {id: 'botId'};
        const msg = makeMessage({
            authorId: 'regularUser',
            users: [
                {id: 'botId', username: 'SecurityBot'},
                {id: 'victim', username: 'Victim'}
            ],
            repliedUser: {id: 'botId'},
            content: 'replying to bot and pinging <@victim>'
        });
        await handler.run(client, msg);
        // Bot easter egg meme is skipped because there is no manual <@botId>
        expect(msg.reply).not.toHaveBeenCalled();
        // But the protected user ping is processed
        expect(mockProcessPing).toHaveBeenCalled();
        expect(mockSendWarning).toHaveBeenCalled();
    });
});

describe('reply pings', () => {
    test('does not punish an auto reply-ping of a protected user when not manually typed', async () => {
        const client = makeClient(makeConfig({
            protectedUsers: ['victim'],
            allowReplyPings: true
        }));
        const victimUser = {
            id: 'victim',
            username: 'V'
        };
        // replied user is the protected victim, content has no manual <@victim>
        const msg = makeMessage({
            users: [victimUser],
            repliedUser: {id: 'victim'},
            content: 'just replying'
        });
        await handler.run(client, msg);
        expect(mockProcessPing).not.toHaveBeenCalled();
    });

    test('still punishes when the protected user is also manually pinged in content', async () => {
        const client = makeClient(makeConfig({
            protectedUsers: ['victim'],
            allowReplyPings: true
        }));
        const victimUser = {
            id: 'victim',
            username: 'V'
        };
        const msg = makeMessage({
            users: [victimUser],
            repliedUser: {id: 'victim'},
            content: 'hey <@victim> look'
        });
        await handler.run(client, msg);
        expect(mockProcessPing).toHaveBeenCalled();
    });
});