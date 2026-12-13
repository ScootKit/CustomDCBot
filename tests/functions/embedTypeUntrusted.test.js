jest.mock('../../main', () => ({client: {config: {}, scnxSetup: false}}), {virtual: true});

describe('embedTypeUntrusted', () => {
    test('untrusted placeholder text never pings, template mentions still do', async () => {
        const {embedTypeUntrusted} = require('../../src/functions/helpers');
        const result = await embedTypeUntrusted('<@111111111111111111> %reason%', {'%reason%': '<@222222222222222222> @everyone'}, ['%reason%']);
        expect(result.allowedMentions).toEqual({parse: [], users: ['111111111111111111'], roles: []});
    });
});
