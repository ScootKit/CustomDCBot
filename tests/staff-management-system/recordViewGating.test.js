/*
 * Viewing another member's promotion history, review history and staff profile (slash commands and the
 * "View Staff Profile" context command) needs the supervisor level; everybody may view their own record.
 * The profiles switch onlyAllowStaffProfile keeps working on top of that. The permission check is the real one.
 */
jest.mock('../../src/functions/helpers', () => ({
    embedTypeV2: jest.fn().mockResolvedValue({content: 'rendered'})
}));

const mockPromotions = {
    ...jest.requireActual('../../modules/staff-management-system/core/promotions'),
    getPromotionHistory: jest.fn().mockResolvedValue()
};
const mockReviews = {
    ...jest.requireActual('../../modules/staff-management-system/core/reviews'),
    getReviewHistory: jest.fn().mockResolvedValue()
};

jest.mock('../../modules/staff-management-system/core/promotions', () => mockPromotions);
jest.mock('../../modules/staff-management-system/core/reviews', () => mockReviews);

const {MessageFlags} = require('discord.js');
const {embedTypeV2} = require('../../src/functions/helpers');
const mgmt = {
    ...mockPromotions,
    ...mockReviews
};
const cmd = require('../../modules/staff-management-system/commands/staff-management');
const contextCommand = require('../../modules/staff-management-system/commands/view-staff-profile');

const NO_PERM = 'staff-management-system.err-gen-no-perm';

const memberWith = (...roleIds) => ({
    permissions: {has: () => false},
    roles: {cache: {some: (fn) => roleIds.some(id => fn({id}))}}
});
const MEMBERS = {
    plainMember: memberWith(),
    plainStaff: memberWith('staff'),
    supervisor: memberWith('sup'),
    management: memberWith('mgmt'),
    administrator: {permissions: {has: (p) => p === 'Administrator'}, roles: {cache: {some: () => false}}}
};
const ALLOWED_FOR_OTHERS = ['supervisor', 'management', 'administrator'];
const DENIED_FOR_OTHERS = ['plainMember', 'plainStaff'];

function makeClient(profiles = {}) {
    return {
        _activeIntents: [],
        configurations: {
            'staff-management-system': {
                configuration: {staffRoles: ['staff'], supervisorRoles: ['sup'], managementRoles: ['mgmt']},
                profiles: {enableProfiles: true, profileEmbedMessage: {embeds: [{}]}, onlyAllowStaffProfile: false, ...profiles},
                reviews: {enableReviews: false}
            }
        },
        models: {
            'staff-management-system': {
                StaffProfile: {findOrCreate: jest.fn().mockResolvedValue([{onDuty: false, activityStatus: null, customIntro: null, customNickname: null}])},
                StaffReview: {findAll: jest.fn().mockResolvedValue([])}
            }
        }
    };
}

function makeInteraction(client, memberKey, {target = 'other', self = 'me'} = {}) {
    const member = MEMBERS[memberKey];
    const targetUser = {id: target, username: 'Target', toString: () => `<@${target}>`, displayAvatarURL: () => 'https://cdn.example/a.png'};
    const user = target === self ? targetUser : {id: self, username: 'Me', toString: () => `<@${self}>`, displayAvatarURL: () => 'https://cdn.example/m.png'};
    return {
        client,
        user,
        member,
        targetUser,
        options: {getUser: jest.fn(() => (target === self ? null : targetUser))},
        guild: {members: {fetch: jest.fn().mockResolvedValue(member)}},
        reply: jest.fn().mockResolvedValue(),
        deferReply: jest.fn().mockResolvedValue(),
        editReply: jest.fn().mockResolvedValue()
    };
}

beforeEach(() => {
    mgmt.getPromotionHistory.mockClear();
    mgmt.getReviewHistory.mockClear();
    embedTypeV2.mockClear();
});

describe.each([
    ['promotion history', ['promotion', 'history'], 'getPromotionHistory'],
    ['review history', ['review', 'history'], 'getReviewHistory']
])('%s', (name, [group, sub], fn) => {
    const run = (i) => cmd.subcommands[group][sub](i);

    test.each(DENIED_FOR_OTHERS)('%s is denied another member\'s record', async (who) => {
        const i = makeInteraction(makeClient(), who);
        await run(i);
        expect(mgmt[fn]).not.toHaveBeenCalled();
        expect(i.reply).toHaveBeenCalledWith({content: NO_PERM, flags: MessageFlags.Ephemeral});
    });

    test.each(ALLOWED_FOR_OTHERS)('%s may view another member\'s record', async (who) => {
        const i = makeInteraction(makeClient(), who);
        await run(i);
        expect(mgmt[fn]).toHaveBeenCalledWith(i.client, i, i.targetUser);
        expect(i.reply).not.toHaveBeenCalled();
    });

    test.each([...DENIED_FOR_OTHERS, ...ALLOWED_FOR_OTHERS])('%s may view their own record', async (who) => {
        const i = makeInteraction(makeClient(), who, {target: 'me'});
        if (group === 'promotion') i.options.getUser = jest.fn(() => i.user);
        await run(i);
        expect(mgmt[fn]).toHaveBeenCalled();
        expect(i.reply).not.toHaveBeenCalled();
    });
});

describe.each([
    ['/staff-management profile view', (i) => {
        i.options.getUser = jest.fn(() => (i.targetUser.id === i.user.id ? null : i.targetUser));
        return cmd.subcommands.profile.view(i);
    }],
    ['the View Staff Profile context command', (i) => contextCommand.run(i)]
])('%s', (name, run) => {
    test.each(DENIED_FOR_OTHERS)('%s is denied another member\'s profile', async (who) => {
        const i = makeInteraction(makeClient(), who);
        await run(i);
        expect(i.editReply).toHaveBeenCalledWith({content: NO_PERM});
        expect(embedTypeV2).not.toHaveBeenCalled();
        expect(i.guild.members.fetch).not.toHaveBeenCalled();
    });

    test.each(ALLOWED_FOR_OTHERS)('%s may view another member\'s profile', async (who) => {
        const i = makeInteraction(makeClient(), who);
        await run(i);
        expect(embedTypeV2).toHaveBeenCalledTimes(1);
        expect(i.editReply).not.toHaveBeenCalledWith({content: NO_PERM});
    });

    test.each([...DENIED_FOR_OTHERS, ...ALLOWED_FOR_OTHERS])('%s may view their own profile when profiles are open to everyone', async (who) => {
        const i = makeInteraction(makeClient(), who, {target: 'me'});
        await run(i);
        expect(embedTypeV2).toHaveBeenCalledTimes(1);
    });

    test('onlyAllowStaffProfile still keeps a non-staff member from their own profile', async () => {
        const i = makeInteraction(makeClient({onlyAllowStaffProfile: true}), 'plainMember', {target: 'me'});
        await run(i);
        expect(i.editReply).toHaveBeenCalledWith({content: 'staff-management-system.err-prof-no-own'});
        expect(embedTypeV2).not.toHaveBeenCalled();
    });

    test('onlyAllowStaffProfile still lets a plain staff member see their own profile but not another one', async () => {
        const own = makeInteraction(makeClient({onlyAllowStaffProfile: true}), 'plainStaff', {target: 'me'});
        await run(own);
        expect(embedTypeV2).toHaveBeenCalledTimes(1);
        const other = makeInteraction(makeClient({onlyAllowStaffProfile: true}), 'plainStaff');
        await run(other);
        expect(other.editReply).toHaveBeenCalledWith({content: NO_PERM});
    });

    test('onlyAllowStaffProfile still applies to the viewed member when a supervisor looks at someone else', async () => {
        const i = makeInteraction(makeClient({onlyAllowStaffProfile: true}), 'supervisor');
        i.guild.members.fetch = jest.fn().mockResolvedValue(MEMBERS.plainMember);
        await run(i);
        expect(i.editReply).toHaveBeenCalledWith({content: 'staff-management-system.err-prof-no-tgt'});
        expect(embedTypeV2).not.toHaveBeenCalled();
    });
});
