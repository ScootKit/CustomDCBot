/*
 * Behavior tests for the LOA/RA status logic in commands/staff-status.js.
 *
 * Covers the exported helpers and request handlers:
 *   - isStatusTypeEnabled(): the master switch + per-type (LOA/RA) gating
 *   - sendStatusDm(): builds the right embed per dmType, no-ops on an unknown
 *     type, and swallows send failures
 *   - logStatusChange(): respects logStatusChanges, resolves the log channel,
 *     and bails when disabled / channel missing
 *   - handleStatusRequest(): disabled gate, duration validation + max-days cap,
 *     duplicate-active-request guard, PENDING vs auto-APPROVED creation, and the
 *     role grant + log on the no-approval path
 *   - handleStatusView(): "no active status" path vs rendering an active request
 *   - handleStatusList(): the active / expired / history where-clause selection
 *     and the empty-result message
 *   - scheduleStatusExpiry(): registers a node-schedule job at the end date and,
 *     when it fires, ends a still-APPROVED request and clears the role
 *
 * helpers (formatDate/dateToDiscordTimestamp/safeSetFooter/embedTypeV2) and
 * node-schedule are mocked; discord.js builders are real via the shim.
 */

jest.mock('../../src/functions/helpers', () => ({
    formatDate: jest.fn(() => 'FMT'),
    dateToDiscordTimestamp: jest.fn(() => '<t:0:F>'),
    safeSetFooter: jest.fn((embed) => embed),
    embedTypeV2: jest.fn().mockResolvedValue({content: 'rendered'}),
    embedTypeUntrusted: jest.fn().mockResolvedValue({content: 'rendered'})
}));
jest.mock('node-schedule', () => ({
    scheduledJobs: {},
    scheduleJob: jest.fn((name, when, cb) => ({
        name,
        when,
        cb,
        cancel: jest.fn()
    }))
}));

const {Op} = require('sequelize');
const schedule = require('node-schedule');
const status = require('../../modules/staff-management-system/commands/staff-status');

function modelStub(methods = {}) {
    return {
        findOne: jest.fn().mockResolvedValue(null),
        findAll: jest.fn().mockResolvedValue([]),
        findByPk: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({id: 1}),
        update: jest.fn().mockResolvedValue(),
        ...methods
    };
}

function makeClient(models = {}, statusConfig = {}, generalConfig = {}) {
    return {
        guildID: 'g1',
        strings: {footer: 'f'},
        logger: {
            error: jest.fn(),
            info: jest.fn(),
            warn: jest.fn()
        },
        guilds: {cache: {get: jest.fn().mockReturnValue(null)}},
        users: {fetch: jest.fn().mockResolvedValue(null)},
        models: {
            'staff-management-system': {
                LoaRequest: modelStub(),
                StaffProfile: modelStub(),
                ...models
            }
        },
        configurations: {
            'staff-management-system': {
                status: {
                    enableStatusSystem: true,
                    enableLoa: true,
                    enableRa: true, ...statusConfig
                },
                configuration: generalConfig
            }
        }
    };
}

describe('isStatusTypeEnabled', () => {
    // isStatusTypeEnabled is not directly exported, but its behavior is reachable
    // through handleStatusRequest's disabled gate. We test it via that surface.
    test('handleStatusRequest refuses when the whole status system is off', async () => {
        const client = makeClient({}, {enableStatusSystem: false});
        const interaction = {
            user: {id: 'u'},
            editReply: jest.fn().mockResolvedValue()
        };
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'why');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-status-disabled')
        }));
    });

    test('handleStatusRequest refuses LOA when only RA is enabled', async () => {
        const client = makeClient({}, {
            enableLoa: false,
            enableRa: true
        });
        const interaction = {
            user: {id: 'u'},
            editReply: jest.fn().mockResolvedValue()
        };
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'why');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-status-disabled')
        }));
    });
});

describe('sendStatusDm', () => {
    function makeUser() {
        return {
            tag: 'U#1',
            send: jest.fn().mockResolvedValue(),
            client: {
                logger: {error: jest.fn()},
                strings: {footer: 'f'}
            }
        };
    }

    test('sends an embed for a known dmType', async () => {
        const user = makeUser();
        await status.sendStatusDm(user, 'LOA', 'approved', {
            approver: 'admin',
            endDate: new Date()
        });
        expect(user.send).toHaveBeenCalledTimes(1);
        expect(user.send.mock.calls[0][0].embeds).toHaveLength(1);
    });

    test('does nothing for an unknown dmType', async () => {
        const user = makeUser();
        await status.sendStatusDm(user, 'LOA', 'nonsense', {});
        expect(user.send).not.toHaveBeenCalled();
    });

    test('swallows send failures and logs them', async () => {
        const user = makeUser();
        user.send = jest.fn().mockRejectedValue(new Error('blocked DMs'));
        await expect(status.sendStatusDm(user, 'RA', 'denied', {
            denier: 'admin',
            reason: 'no'
        })).resolves.toBeUndefined();
        expect(user.client.logger.error).toHaveBeenCalled();
    });
});

describe('logStatusChange', () => {
    test('does nothing when logStatusChanges is disabled', async () => {
        const client = makeClient({}, {logStatusChanges: false});
        await status.logStatusChange(client, 'LOA', 'start', {userId: 'u'});
        expect(client.guilds.cache.get).not.toHaveBeenCalled();
    });

    test('bails when no log channel id is configured', async () => {
        const client = makeClient({}, {logStatusChanges: true});
        await status.logStatusChange(client, 'LOA', 'start', {userId: 'u'});
        // No guild lookup beyond the channel resolution short-circuit
        expect(client.guilds.cache.get).not.toHaveBeenCalled();
    });

    test('sends a start log embed to the resolved channel', async () => {
        const channel = {send: jest.fn().mockResolvedValue()};
        const guild = {channels: {fetch: jest.fn().mockResolvedValue(channel)}};
        const client = makeClient({}, {
            logStatusChanges: true,
            statusChangeLogChannel: 'log-chan'
        });
        client.guilds.cache.get = jest.fn().mockReturnValue(guild);
        await status.logStatusChange(client, 'LOA', 'start', {
            userId: 'u',
            startDate: new Date(),
            endDate: new Date(),
            reason: 'trip',
            approverId: 'admin'
        });
        expect(channel.send).toHaveBeenCalledTimes(1);
        expect(channel.send.mock.calls[0][0].embeds).toHaveLength(1);
    });
});

describe('handleStatusRequest validation', () => {
    function makeInteraction() {
        return {
            user: {
                id: 'u',
                toString: () => '<@u>'
            },
            member: {roles: {add: jest.fn().mockResolvedValue()}},
            guild: {channels: {fetch: jest.fn().mockResolvedValue(null)}},
            editReply: jest.fn().mockResolvedValue()
        };
    }

    test('rejects an unparseable / non-positive duration', async () => {
        const client = makeClient();
        const interaction = makeInteraction();
        await status.handleStatusRequest(client, interaction, 'LOA', 'garbage', 'why');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-invalid-duration')
        }));
    });

    test('rejects durations beyond the configured max', async () => {
        const client = makeClient({}, {loaMaxDays: 7});
        const interaction = makeInteraction();
        await status.handleStatusRequest(client, interaction, 'LOA', '30d', 'why');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-duration-max')
        }));
    });

    test('rejects when an overlapping active request already exists', async () => {
        const client = makeClient({LoaRequest: modelStub({findOne: jest.fn().mockResolvedValue({id: 9})})});
        const interaction = makeInteraction();
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'why');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-status-exists')
        }));
    });

    test('creates a PENDING request when approval is required', async () => {
        const create = jest.fn().mockResolvedValue({id: 12});
        const client = makeClient({LoaRequest: modelStub({create})}, {requireLoaApproval: true});
        const interaction = makeInteraction();
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'vacation');
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            status: 'PENDING',
            type: 'LOA',
            userId: 'u'
        }));
        expect(interaction.member.roles.add).not.toHaveBeenCalled();
    });

    test('auto-approves as ACTIVE and grants the role when approval is not required', async () => {
        const create = jest.fn().mockResolvedValue({id: 13});
        const client = makeClient(
            {LoaRequest: modelStub({create})},
            {
                requireLoaApproval: false,
                loaRole: 'loa-role'
            }
        );
        const interaction = makeInteraction();
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'vacation');
        expect(create).toHaveBeenCalledWith(expect.objectContaining({status: 'ACTIVE', note: null, reminderSent: false}));
        expect(interaction.member.roles.add).toHaveBeenCalledWith('loa-role');
    });

    test('rejects invalid or past start-date values', async () => {
        const client = makeClient();
        const interaction = makeInteraction();
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'vacation', '99-99-2026');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-invalid-start-date')
        }));

        interaction.editReply.mockClear();
        await status.handleStatusRequest(client, interaction, 'LOA', '5d', 'vacation', '01-01-2020');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-past-start-date')
        }));
    });

    test('creates SCHEDULED request for future start-date when auto-approved and does not add role yet', async () => {
        const create = jest.fn().mockResolvedValue({id: 14});
        const client = makeClient(
            {LoaRequest: modelStub({create})},
            {requireLoaApproval: false, loaRole: 'loa-role'}
        );
        const interaction = makeInteraction();
        const future = new Date(Date.now() + 5 * 86400000);
        const dd = String(future.getDate()).padStart(2, '0');
        const mm = String(future.getMonth() + 1).padStart(2, '0');
        const yyyy = future.getFullYear();

        await status.handleStatusRequest(client, interaction, 'LOA', '3d', 'trip', `${dd}-${mm}-${yyyy}`, 'Bob covers my shift');
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            status: 'SCHEDULED',
            note: 'Bob covers my shift'
        }));
        const createdPayload = create.mock.calls[0][0];
        expect(createdPayload.endDate.getTime() - createdPayload.startDate.getTime()).toBe(3 * 86400000);
        expect(interaction.member.roles.add).not.toHaveBeenCalled();
    });

    test('shows N/A in the approval embed when note is omitted and saves log message ids', async () => {
        const reqUpdate = jest.fn().mockResolvedValue();
        const send = jest.fn().mockResolvedValue({id: 'req-log-msg-1'});
        const channel = {id: 'log-chan', send};
        const client = makeClient(
            {LoaRequest: modelStub({create: jest.fn().mockResolvedValue({id: 15, userId: 'u', update: reqUpdate})})},
            {requireLoaApproval: true, statusLogChannel: 'log-chan'}
        );
        const interaction = makeInteraction();
        interaction.guild.channels.fetch = jest.fn().mockResolvedValue(channel);

        await status.handleStatusRequest(client, interaction, 'LOA', '2d', 'rest', null, '   ');
        const embed = send.mock.calls[0][0].embeds[0];
        const noteField = embed.fields.find(f => f.name.includes('label-note'));
        expect(noteField.value).toContain('label-na');
        expect(reqUpdate).toHaveBeenCalledWith({logChannelId: 'log-chan', logMessageId: 'req-log-msg-1'});
    });
});

describe('handleStatusView', () => {
    test('reports self-phrased message when viewing own status with no active request', async () => {
        const client = makeClient();
        const interaction = {
            user: {
                id: 'u',
                username: 'U'
            },
            editReply: jest.fn().mockResolvedValue()
        };
        await status.handleStatusView(client, interaction, 'LOA', null);
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('no-active-status-self')
        }));
    });

    test('reports third-person message when viewing another user with no active status', async () => {
        const client = makeClient();
        const interaction = {
            user: {
                id: 'viewer',
                username: 'Viewer'
            },
            editReply: jest.fn().mockResolvedValue()
        };
        await status.handleStatusView(client, interaction, 'LOA', {id: 'other', username: 'Other'});
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: 'staff-management-system.no-active-status(label=LoA,user=Other)'
        }));
    });

    test('renders enriched embed with non-caps status label, note, details and action buttons', async () => {
        const start = new Date();
        const end = new Date(start.getTime() + 4 * 86400000);
        const request = {
            id: 22,
            status: 'ACTIVE',
            startDate: start,
            endDate: end,
            reason: 'trip',
            note: 'Alice covers',
            approverId: 'sup1'
        };
        const client = makeClient({
            LoaRequest: modelStub({
                findOne: jest.fn().mockResolvedValue(request),
                count: jest.fn().mockResolvedValue(2)
            })
        });
        const user = {
            id: 'u',
            username: 'U',
            displayAvatarURL: () => 'https://cdn.example/a.png'
        };
        const interaction = {
            user,
            editReply: jest.fn().mockResolvedValue()
        };
        await status.handleStatusView(client, interaction, 'LOA', user);
        const payload = interaction.editReply.mock.calls[0][0];
        expect(payload.embeds).toHaveLength(1);
        expect(payload.embeds[0].description).toContain('status-label-active');
        expect(payload.embeds[0].fields.some(f => f.value === 'staff-management-system.status-label-active')).toBe(true);
        expect(payload.embeds[0].fields.some(f => f.value === 'Alice covers')).toBe(true);
        expect(payload.components).toHaveLength(1);
        expect(payload.components[0].components.map(c => c.custom_id)).toEqual([
            'staff-mgmt_req-cancel_22',
            'staff-mgmt_req-ext_22',
            'staff-mgmt_loa-hist_u_1'
        ]);
    });

    test('renders N/A for Approved by when request is still PENDING', async () => {
        const start = new Date();
        const end = new Date(start.getTime() + 2 * 86400000);
        const request = {
            id: 23,
            status: 'PENDING',
            startDate: start,
            endDate: end,
            reason: 'family',
            note: null,
            approverId: null
        };
        const client = makeClient({
            LoaRequest: modelStub({
                findOne: jest.fn().mockResolvedValue(request),
                count: jest.fn().mockResolvedValue(1)
            })
        });
        const user = {
            id: 'u',
            username: 'U',
            displayAvatarURL: () => 'https://cdn.example/a.png'
        };
        const interaction = {
            user,
            editReply: jest.fn().mockResolvedValue()
        };
        await status.handleStatusView(client, interaction, 'LOA', user);
        const payload = interaction.editReply.mock.calls[0][0];
        const approverField = payload.embeds[0].fields.find(f => f.name.includes('label-appr-by'));
        expect(approverField.value).toBe('staff-management-system.label-na');
    });
});

describe('handleStatusList', () => {
    test('reports an empty result set', async () => {
        const client = makeClient();
        const interaction = {editReply: jest.fn().mockResolvedValue()};
        await status.handleStatusList(client, interaction, 'LOA', 'active');
        expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('err-no-recs')
        }));
    });

    test('active filter searches ACTIVE/APPROVED + future-dated rows', async () => {
        const findAll = jest.fn().mockResolvedValue([{
            userId: 'u',
            status: 'ACTIVE',
            startDate: new Date(),
            endDate: new Date(),
            reason: 'r',
            note: null
        }]);
        const client = makeClient({LoaRequest: modelStub({findAll})});
        const interaction = {editReply: jest.fn().mockResolvedValue()};
        await status.handleStatusList(client, interaction, 'LOA', 'active');
        const where = findAll.mock.calls[0][0].where;
        expect(where.status[Op.in]).toEqual(['ACTIVE', 'APPROVED']);
        expect(where.endDate[Op.gt]).toBeInstanceOf(Date);
    });

    test('scheduled filter searches SCHEDULED + future-dated rows', async () => {
        const findAll = jest.fn().mockResolvedValue([{
            userId: 'u',
            status: 'SCHEDULED',
            startDate: new Date(Date.now() + 86400000),
            endDate: new Date(Date.now() + 3 * 86400000),
            reason: 'r'
        }]);
        const client = makeClient({LoaRequest: modelStub({findAll})});
        const interaction = {editReply: jest.fn().mockResolvedValue()};
        await status.handleStatusList(client, interaction, 'LOA', 'scheduled');
        const where = findAll.mock.calls[0][0].where;
        expect(where.status).toBe('SCHEDULED');
        expect(where.endDate[Op.gt]).toBeInstanceOf(Date);
    });

    test('expired filter searches expired/ended statuses within the recent window', async () => {
        const findAll = jest.fn().mockResolvedValue([{
            userId: 'u',
            status: 'EXPIRED',
            startDate: new Date(),
            endDate: new Date(),
            reason: 'r'
        }]);
        const client = makeClient({LoaRequest: modelStub({findAll})});
        const interaction = {editReply: jest.fn().mockResolvedValue()};
        await status.handleStatusList(client, interaction, 'LOA', 'expired');
        const where = findAll.mock.calls[0][0].where;
        expect(where.status[Op.in]).toEqual(['EXPIRED', 'ENDED_EARLY', 'ENDED', 'APPROVED', 'ACTIVE']);
        expect(Array.isArray(where.endDate[Op.between])).toBe(true);
    });
});

describe('scheduleStatusExpiry', () => {
    beforeEach(() => {
        schedule.scheduleJob.mockClear();
        schedule.scheduledJobs = {};
    });

    test('schedules a job at the request end date', () => {
        const client = makeClient();
        const endDate = new Date(Date.now() + 86400000);
        status.scheduleStatusExpiry(client, {
            id: 7,
            endDate
        });
        expect(schedule.scheduleJob).toHaveBeenCalledTimes(1);
        const [name, when] = schedule.scheduleJob.mock.calls[0];
        expect(name).toBe('staff-mgmt-status-expiry-7');
        expect(when.getTime()).toBe(endDate.getTime());
    });

    test('cancels an existing job for the same request before re-scheduling', () => {
        const cancel = jest.fn();
        schedule.scheduledJobs['staff-mgmt-status-expiry-7'] = {cancel};
        const client = makeClient();
        status.scheduleStatusExpiry(client, {
            id: 7,
            endDate: new Date(Date.now() + 1000)
        });
        expect(cancel).toHaveBeenCalled();
    });

    test('the fired callback expires a still-ACTIVE request and clears the role', async () => {
        const req = {
            id: 7,
            status: 'ACTIVE',
            type: 'LOA',
            userId: 'target',
            startDate: new Date(),
            endDate: new Date(Date.now() - 1000),
            reason: 'r',
            note: 'n',
            update: jest.fn().mockResolvedValue()
        };
        const member = {
            user: {
                tag: 'T#1',
                send: jest.fn().mockResolvedValue(),
                client: {
                    logger: {error: jest.fn()},
                    strings: {}
                }
            },
            roles: {remove: jest.fn().mockResolvedValue()}
        };
        const guild = {members: {fetch: jest.fn().mockResolvedValue(member)}};
        const client = makeClient(
            {LoaRequest: modelStub({findByPk: jest.fn().mockResolvedValue(req)})},
            {
                loaRole: 'loa-role',
                logStatusChanges: false
            }
        );
        client.guilds.cache.get = jest.fn().mockReturnValue(guild);
        status.scheduleStatusExpiry(client, {
            id: 7,
            endDate: new Date(Date.now() + 1000)
        });
        const cb = schedule.scheduleJob.mock.calls[0][2];
        await cb();
        expect(req.update).toHaveBeenCalledWith({status: 'EXPIRED'});
        expect(member.roles.remove).toHaveBeenCalledWith('loa-role');
    });

    test('the fired callback no-ops if the request is no longer ACTIVE/SCHEDULED', async () => {
        const req = {
            id: 7,
            status: 'EXPIRED',
            type: 'LOA',
            userId: 'target',
            endDate: new Date(Date.now() - 1000),
            update: jest.fn()
        };
        const client = makeClient({LoaRequest: modelStub({findByPk: jest.fn().mockResolvedValue(req)})});
        status.scheduleStatusExpiry(client, {
            id: 7,
            endDate: new Date(Date.now() + 1000)
        });
        const cb = schedule.scheduleJob.mock.calls[0][2];
        await cb();
        expect(req.update).not.toHaveBeenCalled();
    });
});

describe('expiry reminders, live boards, approval timing & user view actions', () => {
    const coreStatus = require('../../modules/staff-management-system/core/staffStatus');
    const helpersMock = require('../../src/functions/helpers');

    beforeEach(() => {
        schedule.scheduleJob.mockClear();
        schedule.scheduledJobs = {};
        helpersMock.embedTypeV2.mockClear();
        helpersMock.embedTypeUntrusted.mockClear();
    });

    test('scheduleStatusReminder schedules X hours before expiry and sends DM once', async () => {
        const endDate = new Date(Date.now() + 48 * 3600000);
        const req = {
            id: 91,
            userId: 'u1',
            type: 'LOA',
            status: 'ACTIVE',
            startDate: new Date(),
            endDate,
            reason: 'break',
            note: 'Covered by @everyone',
            reminderSent: false,
            update: jest.fn().mockResolvedValue()
        };
        const userSend = jest.fn().mockResolvedValue();
        const client = makeClient(
            {LoaRequest: modelStub({findByPk: jest.fn().mockResolvedValue(req)})},
            {
                enableExpiryReminder: true,
                reminderHoursBefore: 12,
                expiryReminderMessage: {_schema: 'v3', embeds: [{}]}
            }
        );
        client.users.fetch = jest.fn().mockResolvedValue({id: 'u1', username: 'U1', toString: () => '<@u1>', send: userSend});

        coreStatus.scheduleStatusReminder(client, req);
        expect(schedule.scheduleJob).toHaveBeenCalledTimes(1);
        const [jobName, remindWhen, cb] = schedule.scheduleJob.mock.calls[0];
        expect(jobName).toBe('staff-mgmt-status-reminder-91');
        expect(remindWhen.getTime()).toBe(endDate.getTime() - 12 * 3600000);

        await cb();
        expect(req.update).toHaveBeenCalledWith({reminderSent: true});
        expect(helpersMock.embedTypeUntrusted).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({'%hours%': '12', '%note%': 'Covered by @everyone'}),
            ['%reason%', '%note%'],
            client
        );
        expect(userSend).toHaveBeenCalledTimes(1);
    });

    test('updateStatusBoard posts/updates separate live LoA board with buttons and no pings', async () => {
        const send = jest.fn().mockResolvedValue({id: 'board-msg-1'});
        const channel = {id: 'board-chan', messages: {fetch: jest.fn()}, send};
        const recordUpdate = jest.fn().mockResolvedValue();
        const boardRecord = {type: 'LOA', channelId: 'board-chan', messageId: null, update: recordUpdate};
        const client = makeClient(
            {
                LoaRequest: modelStub({
                    findAll: jest.fn().mockResolvedValue([{userId: 'u1', endDate: new Date(Date.now() + 3600000), note: null}])
                }),
                StatusListMessage: modelStub({
                    findOrCreate: jest.fn().mockResolvedValue([boardRecord])
                })
            },
            {
                loaBoardChannel: 'board-chan',
                loaBoardMessage: {_schema: 'v3', embeds: [{title: 'LoA'}]}
            }
        );
        client.guilds.cache.get = jest.fn().mockReturnValue({
            channels: {fetch: jest.fn().mockResolvedValue(channel)}
        });

        await coreStatus.updateStatusBoard(client, 'LOA');
        expect(send).toHaveBeenCalledTimes(1);
        const sentPayload = send.mock.calls[0][0];
        expect(sentPayload.allowedMentions).toEqual({parse: []});
        expect(sentPayload.components).toHaveLength(1);
        expect(sentPayload.components[0].components.map(c => c.custom_id)).toEqual([
            'staff-mgmt_board-req_loa',
            'staff-mgmt_board-view_loa'
        ]);
        expect(recordUpdate).toHaveBeenCalledWith({messageId: 'board-msg-1', channelId: 'board-chan'});
    });

    test('handleStatusApproveButton keeps original endDate (from request time) and sets ACTIVE or SCHEDULED', async () => {
        const futureStart = new Date(Date.now() + 86400000);
        const futureEnd = new Date(futureStart.getTime() + 2 * 86400000);
        const req = {
            id: 50,
            userId: 'u1',
            type: 'RA',
            status: 'PENDING',
            startDate: futureStart,
            endDate: futureEnd,
            reason: 'exams',
            update: jest.fn().mockResolvedValue()
        };
        const client = makeClient({LoaRequest: modelStub({findByPk: jest.fn().mockResolvedValue(req)})});
        const interaction = {
            member: {permissions: {has: () => true}, roles: {cache: {some: () => false}}},
            user: {id: 'sup1', tag: 'Sup#1'},
            guild: {members: {fetch: jest.fn().mockResolvedValue(null)}},
            message: {embeds: [{title: 'New RA Request', fields: []}]},
            deferUpdate: jest.fn().mockResolvedValue(),
            editReply: jest.fn().mockResolvedValue(),
            reply: jest.fn().mockResolvedValue()
        };

        await coreStatus.handleStatusApproveButton(client, interaction, '50');
        expect(req.update).toHaveBeenCalledWith({status: 'SCHEDULED', approverId: 'sup1'});
        expect(req.endDate).toBe(futureEnd);
        expect(schedule.scheduleJob).toHaveBeenCalledWith('staff-mgmt-status-start-50', futureStart, expect.any(Function));
    });

    test('handleRequestCancel cancels a PENDING request and edits its approval log message to red with no buttons', async () => {
        const logMsgEdit = jest.fn().mockResolvedValue();
        const logMsg = {
            embeds: [{title: 'New LOA Request', fields: []}],
            edit: logMsgEdit
        };
        const req = {
            id: 60,
            userId: 'u1',
            type: 'LOA',
            status: 'PENDING',
            startDate: new Date(),
            endDate: new Date(Date.now() + 86400000),
            reason: 'trip',
            logChannelId: 'req-log-chan',
            logMessageId: 'req-log-msg',
            update: jest.fn().mockResolvedValue()
        };
        const client = makeClient({
            LoaRequest: modelStub({
                findByPk: jest.fn().mockResolvedValue(req),
                count: jest.fn().mockResolvedValue(1)
            })
        });
        client.guilds.cache.get = jest.fn().mockReturnValue({
            channels: {
                fetch: jest.fn().mockResolvedValue({
                    messages: {fetch: jest.fn().mockResolvedValue(logMsg)}
                })
            }
        });
        const interaction = {
            customId: 'staff-mgmt_req-cancel_60',
            user: {id: 'u1', tag: 'U1#0', username: 'U1', displayAvatarURL: () => 'https://cdn.example/a.png'},
            update: jest.fn().mockResolvedValue(),
            reply: jest.fn().mockResolvedValue()
        };

        await coreStatus.handleRequestCancel(client, interaction);
        expect(req.update).toHaveBeenCalledWith({status: 'CANCELLED'});
        expect(logMsgEdit).toHaveBeenCalledTimes(1);
        const edited = logMsgEdit.mock.calls[0][0];
        expect(edited.components).toEqual([]);
        expect(edited.embeds[0].color).toBe(0xE74C3C);
        expect(edited.embeds[0].fields.some(f => f.value.includes('req-cancelled-by'))).toBe(true);
        expect(interaction.update).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining('succ-req-cancelled')
        }));
    });
});