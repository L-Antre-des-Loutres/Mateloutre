const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, after } = require('node:test');

// The state file is resolved from the working directory: keep the real one out of the tests
const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiny-'));
process.chdir(dir);
process.env.SHINY_CHANNEL_ID = 'shiny';
process.env.MODERATION_CHANNEL_ID = 'mod';
// No log may reach the Discord webhooks
for (const kind of ['SUCCESS', 'LOGS', 'WARNS', 'ERRORS']) process.env[`ENABLE_DISCORD_${kind}`] = 'false';

const build = p => require(path.join(root, 'build/app', p));
const { MonthlyShinyService } = build('utils/monthlyShiny/monthlyShinyService.js');
const { clientGatewayIntent } = build('config/client.js');
const { announceMonthlyShiny, previewNextMonthlyShiny } = build('config/task.js');
const command = build('commands/shinyAnnonce.js').default;

const STATE = path.join(dir, 'cache', 'monthly_shiny_state.json');
const DEC_31 = new Date(2026, 11, 31, 17);
const make = (id, month, confirmed) => ({
    record: { id, month, pokemon_symbol: id, is_confirmed: confirmed, is_announced: false },
    name: id, artworkUrl: undefined, forms: [{ name: id }],
});

let sent, allowed, january;
const channel = id => ({
    id, guildId: 'guild', isTextBased: () => true, permissionsFor: () => ({ has: () => allowed }),
    send: async m => { sent.push({ id, title: m.embeds[0].data.title, text: m.embeds[0].data.description }); return { id: 'm', channelId: id }; },
    messages: { fetch: async () => ({ components: [] }) },
});

beforeEach(() => {
    fs.rmSync(STATE, { force: true });
    sent = [];
    allowed = true;
    january = undefined;
    clientGatewayIntent.channels.fetch = async id => channel(id);
    MonthlyShinyService.getCurrent = async () => january?.record.is_confirmed ? january : undefined;
    // The command always uses today's date; the automatic announcement is tested in January
    MonthlyShinyService.startCurrentMonth = async now => now.getFullYear() === 2027 && now.getMonth() === 0
        ? (january ??= make('jan', '2027-01-01 00:00:00.000Z', true))
        : make('dec', '2026-12-01 00:00:00.000Z', true);
    MonthlyShinyService.getOrDraftNextMonth = async () => january ??= make('jan', '2027-01-01 00:00:00.000Z', false);
    MonthlyShinyService.confirm = async () => { january.record.is_confirmed = true; return january; };
    MonthlyShinyService.setAnnounced = async (id, value) => {
        if (id === 'jan') january = { ...january, record: { ...january.record, is_announced: value } };
    };
    MonthlyShinyService.closePreviousMonths = async () => undefined;
});

after(() => {
    process.chdir(root);
    fs.rmSync(dir, { recursive: true, force: true });
});

async function run(mois, salon, inGuild = true) {
    const replies = [];
    await command.execute({
        inGuild: () => inGuild, client: clientGatewayIntent, user: { tag: 'staff' },
        options: { getString: () => mois, getChannel: () => ({ id: salon }) },
        deferReply: async () => undefined, editReply: async r => replies.push(r),
    });
    return replies;
}

test('the command announces the chosen month in the chosen channel', async () => {
    assert.deepEqual(await run('current', 'general'), ['dec annoncé dans <#general>.']);
    assert.deepEqual(await run('next', 'annonces'), ['jan annoncé dans <#annonces>.']);
    assert.deepEqual(sent.map(m => [m.id, m.title]), [
        ['general', 'Shiny du mois de décembre 2026 : dec'],
        ['annonces', 'Shiny du mois de janvier 2027 : jan'],
    ]);
    assert.match(sent[0].text, /^Ce mois-ci, on chasse/);
    assert.match(sent[1].text, /^En janvier 2027, on chasse/);
    assert.equal(january.record.is_confirmed, true);
});

const jan = (day, hour) => new Date(2027, 0, day, hour);

test('without the command, the month is announced once on the 1st from 8:00', async () => {
    await announceMonthlyShiny(DEC_31);
    await announceMonthlyShiny(jan(1, 7));
    assert.equal(sent.length, 0);
    await announceMonthlyShiny(jan(1, 8));
    await announceMonthlyShiny(jan(1, 9));
    assert.deepEqual(sent.map(m => m.id), ['shiny']);
});

test('no automatic catch-up after the 1st', async () => {
    await announceMonthlyShiny(jan(2, 8));
    assert.equal(sent.length, 0);
});

test('already announced with the command, in any channel: no automatic announcement', async () => {
    await run('next', 'general');
    // Sending December again must not make the bot forget January
    await run('current', 'general');
    await announceMonthlyShiny(jan(1, 8));
    assert.deepEqual(sent.map(m => m.title), [
        'Shiny du mois de janvier 2027 : jan',
        'Shiny du mois de décembre 2026 : dec',
    ]);
});

test('a message that could not be sent is retried the next hour', async () => {
    let broken = true;
    clientGatewayIntent.channels.fetch = async id => {
        const c = channel(id);
        return broken ? { ...c, send: async () => { throw new Error('down'); } } : c;
    };
    await announceMonthlyShiny(jan(1, 8));
    assert.equal(january.record.is_announced, false);
    broken = false;
    await announceMonthlyShiny(jan(1, 9));
    assert.equal(sent.length, 1);
    assert.equal(january.record.is_announced, true);
});

test('a month announced early gets no preview afterwards', async () => {
    await run('next', 'annonces');
    await previewNextMonthlyShiny(DEC_31);
    assert.deepEqual(sent.map(m => m.id), ['annonces']);
});

test('nothing is drawn or sent in DMs, or in a channel the bot cannot write to', async () => {
    assert.equal(command.data.toJSON().default_member_permissions, String(1n << 5n));
    assert.match((await run('next', 'annonces', false))[0], /sur le serveur/);
    allowed = false;
    assert.match((await run('next', 'annonces'))[0], /Je ne peux pas/);
    assert.equal(sent.length, 0);
    assert.equal(january, undefined);
});
