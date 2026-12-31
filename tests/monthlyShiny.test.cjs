const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    getMonthStart,
    getNextMonthStart,
    toPocketBaseDate,
    formatMonth,
    ofMonth,
    getEligiblePokemon,
    pickMonthlyShiny,
    getShinyArtworkUrl,
} = require('../build/app/utils/monthlyShiny/monthlyShinyLogic.js');
const { buildShinyCustomId, parseShinyCustomId } = require('../build/app/utils/monthlyShiny/monthlyShinyEmbeds.js');

const pkmn = (id, dex, symbol = `p${id}`, tags = []) =>
    ({ id, name: `P${id}`, type1: 'Eau', type2: null, generation: 1, height: 1, weight: 1, tags, nationalDexNumber: dex, symbol });

test('month boundaries follow the local calendar and use the PocketBase date format', () => {
    assert.equal(toPocketBaseDate(getMonthStart(new Date(2026, 10, 20, 15))), '2026-11-01 00:00:00.000Z');
    assert.equal(toPocketBaseDate(getMonthStart(new Date(2026, 10, 30, 23, 59))), '2026-11-01 00:00:00.000Z');
    assert.equal(toPocketBaseDate(getNextMonthStart(new Date(2026, 11, 15))), '2027-01-01 00:00:00.000Z');
    assert.equal(formatMonth('2026-11-01 00:00:00.000Z'), 'novembre 2026');
    assert.equal(ofMonth('2026-11-01 00:00:00.000Z'), 'de novembre 2026');
    assert.equal(ofMonth('2027-04-01 00:00:00.000Z'), "d'avril 2027");
});

test('eligible pool drops legendaries, mythicals, missing dex or symbol and duplicate forms', () => {
    const list = [
        pkmn(25, 25, 'pikachu'), pkmn(1025, 25, 'pikachu-alola'),
        pkmn(150, 150, 'mewtwo', ['legendary']), pkmn(151, 151, 'mew', ['mythical']),
        pkmn(9999, undefined),
        { ...pkmn(7, 7), symbol: undefined },
    ];
    assert.deepEqual(getEligiblePokemon(list).map(p => p.symbol), ['pikachu']);
});

test('pickMonthlyShiny avoids recent picks, and falls back when nothing else is left', () => {
    const list = [pkmn(1, 1, 'a'), pkmn(4, 4, 'b'), pkmn(7, 7, 'c')];
    for (let i = 0; i < 20; i++) {
        assert.equal(pickMonthlyShiny(list, ['a', 'b']).symbol, 'c');
    }
    assert.ok(pickMonthlyShiny(list, ['a', 'b', 'c'], () => 0));
    assert.equal(pickMonthlyShiny([], []), undefined);
});

test('shiny artwork URL and button ids round-trip', () => {
    assert.match(getShinyArtworkUrl(25), /official-artwork\/shiny\/25\.png$/);
    const id = buildShinyCustomId('validate', 'abc123def456ghi', '123456789012345678');
    assert.ok(id.length <= 100);
    assert.deepEqual(parseShinyCustomId(id), { action: 'validate', statsId: 'abc123def456ghi', discordId: '123456789012345678' });
    assert.deepEqual(parseShinyCustomId(buildShinyCustomId('refuse', 'x', '1')), { action: 'refuse', statsId: 'x', discordId: '1' });
    assert.equal(parseShinyCustomId('ss_ok:abc:1'), undefined);
});

test('preview button ids carry the monthly_shiny record id', () => {
    const { buildPreviewCustomId, parsePreviewCustomId } = require('../build/app/utils/monthlyShiny/monthlyShinyEmbeds.js');
    assert.equal(buildPreviewCustomId('reroll', '7aj6b167o5l886g'), 'shiny_reroll:7aj6b167o5l886g');
    assert.deepEqual(parsePreviewCustomId('shiny_reroll:7aj6b167o5l886g'), { action: 'reroll', shinyId: '7aj6b167o5l886g' });
    assert.deepEqual(parsePreviewCustomId(buildPreviewCustomId('confirm', 'abc')), { action: 'confirm', shinyId: 'abc' });
    // Moderation buttons have three parts and must not be taken for preview ones
    assert.equal(parsePreviewCustomId('shiny_ok:abc:1'), undefined);
    assert.equal(parsePreviewCustomId('shiny_reroll:'), undefined);
});

test('regional forms count for the hunt, battle-only forms do not', () => {
    const { formsFromVarieties, regionalFormLabel } = require('../build/app/utils/monthlyShiny/monthlyShinyForms.js');
    const v = (name, id, isDefault = false) => ({ is_default: isDefault, pokemon: { name, url: `https://pokeapi.co/api/v2/pokemon/${id}/` } });

    const zorua = formsFromVarieties([v('zorua', 570, true), v('zorua-hisui', 10238)], 570, 'Zorua');
    assert.deepEqual(zorua.map(f => f.name), ['Zorua', 'Zorua de Hisui']);
    assert.match(zorua[1].artworkUrl, /official-artwork\/shiny\/10238\.png$/);

    const charizard = formsFromVarieties(
        [v('charizard', 6, true), v('charizard-mega-x', 10034), v('charizard-gmax', 10196)], 6, 'Dracaufeu');
    assert.deepEqual(charizard.map(f => f.name), ['Dracaufeu']);

    assert.equal(regionalFormLabel('tauros-paldea-aqua-breed', 'tauros', 'Tauros'), 'Tauros de Paldea (Race Aquatique)');
    assert.equal(regionalFormLabel('vulpix-alola', 'vulpix', 'Goupix'), "Goupix d'Alola");
    assert.equal(regionalFormLabel('darmanitan-galar-zen', 'darmanitan', 'Darumacho'), undefined);
    assert.equal(regionalFormLabel('raticate-totem-alola', 'raticate', 'Rattatac'), undefined);
});

test('screenshots are shrunk to 1920 px JPEG, small or GIF ones are kept as they are', async () => {
    const { createCanvas, loadImage } = require('canvas');
    const { compressScreenshot, fitSize } = require('../build/app/utils/monthlyShiny/screenshotCompression.js');

    assert.deepEqual(fitSize(4032, 3024), { width: 1920, height: 1440 });
    assert.deepEqual(fitSize(1080, 2400), { width: 864, height: 1920 });
    assert.deepEqual(fitSize(1280, 720), { width: 1280, height: 720 });

    // A noisy 4032×3024 PNG, like a phone photo of a screen
    const big = createCanvas(4032, 3024);
    const ctx = big.getContext('2d');
    const img = ctx.createImageData(4032, 3024);
    for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = (i * 7) % 255; img.data[i + 1] = (i * 13) % 255; img.data[i + 2] = Math.random() * 255; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const bigPng = big.toBuffer('image/png');
    const out = await compressScreenshot(bigPng, 'image/png');
    assert.equal(out.compressed, true);
    assert.equal(out.contentType, 'image/jpeg');
    const decoded = await loadImage(out.buffer);
    assert.equal(decoded.width, 1920);
    assert.equal(decoded.height, 1440);
    assert.ok(out.buffer.length < bigPng.length / 5, `${bigPng.length} → ${out.buffer.length}`);

    // A small Switch-sized screenshot is kept untouched
    const small = createCanvas(1280, 720).toBuffer('image/png');
    const kept = await compressScreenshot(small, 'image/png');
    assert.equal(kept.compressed, false);
    assert.equal(kept.buffer, small);

    const gif = Buffer.from('GIF89a');
    assert.equal((await compressScreenshot(gif, 'image/gif')).buffer, gif);
});
