import axios from "axios";
import { otterlogs } from "../../../otterbots/utils/otterlogs";
import { getShinyArtworkUrl } from "./monthlyShinyLogic";

/** A form that counts for the monthly hunt (the base form, or a regional one). */
export interface ShinyForm {
    /** PokeAPI pokemon name, e.g. "zorua-hisui". */
    pokeApiName: string;
    /** French label, e.g. "Zorua de Hisui". */
    name: string;
    artworkUrl: string;
}

interface PokeApiVariety {
    is_default: boolean;
    pokemon: { name: string; url: string };
}

const REGIONS: Record<string, string> = {
    alola: "d'Alola",
    galar: "de Galar",
    hisui: "de Hisui",
    paldea: "de Paldea",
};

/** Paldean Tauros breeds. */
const BREEDS: Record<string, string> = {
    "combat-breed": "Race Combative",
    "blaze-breed": "Race Flamboyante",
    "aqua-breed": "Race Aquatique",
};

/** Battle-only or event forms that cannot be hunted, even when regional (e.g. Galarian Zen Darmanitan). */
const EXCLUDED_FORM_PARTS = ["mega", "gmax", "totem", "zen"];

/**
 * French label of a regional variety, or undefined if the variety is not a huntable regional form.
 * "zorua-hisui" + "Zorua" → "Zorua de Hisui"
 */
export function regionalFormLabel(pokeApiName: string, speciesName: string, baseName: string): string | undefined {
    if (!pokeApiName.startsWith(`${speciesName}-`)) return undefined;
    const parts = pokeApiName.slice(speciesName.length + 1).split("-");
    if (parts.some(p => EXCLUDED_FORM_PARTS.includes(p))) return undefined;

    const region = REGIONS[parts[0]];
    if (!region) return undefined;

    const breed = BREEDS[parts.slice(1).join("-")];
    return breed ? `${baseName} ${region} (${breed})` : `${baseName} ${region}`;
}

/** PokeAPI id from a resource URL ("https://pokeapi.co/api/v2/pokemon/10238/" → 10238). */
export function pokeApiIdFromUrl(url: string): number | undefined {
    const match = /\/(\d+)\/?$/.exec(url);
    return match ? Number(match[1]) : undefined;
}

/**
 * Base form + regional forms of a species, from its PokeAPI varieties.
 */
export function formsFromVarieties(varieties: PokeApiVariety[], nationalDexNumber: number, baseName: string): ShinyForm[] {
    const base = varieties.find(v => v.is_default);
    const speciesName = base?.pokemon.name ?? "";
    const forms: ShinyForm[] = [{
        pokeApiName: speciesName,
        name: baseName,
        artworkUrl: getShinyArtworkUrl(nationalDexNumber),
    }];

    for (const v of varieties) {
        if (v.is_default) continue;
        const label = regionalFormLabel(v.pokemon.name, speciesName, baseName);
        const id = pokeApiIdFromUrl(v.pokemon.url);
        if (!label || !id) continue;
        forms.push({ pokeApiName: v.pokemon.name, name: label, artworkUrl: getShinyArtworkUrl(id) });
    }
    return forms;
}

const formsCache = new Map<number, ShinyForm[]>();

/**
 * Forms of a species that count for the hunt. Falls back to the base form alone
 * if PokeAPI cannot be reached (not cached, so the next call retries).
 */
export async function getHuntableForms(nationalDexNumber: number, baseName: string): Promise<ShinyForm[]> {
    const cached = formsCache.get(nationalDexNumber);
    if (cached) return cached;

    try {
        const { data } = await axios.get<{ varieties: PokeApiVariety[] }>(
            `https://pokeapi.co/api/v2/pokemon-species/${nationalDexNumber}`,
            { timeout: 10_000 },
        );
        const forms = formsFromVarieties(data.varieties, nationalDexNumber, baseName);
        formsCache.set(nationalDexNumber, forms);
        return forms;
    } catch (error) {
        otterlogs.warn(`Shiny du mois : formes introuvables pour le n°${nationalDexNumber} : ${error}`);
        return [{ pokeApiName: "", name: baseName, artworkUrl: getShinyArtworkUrl(nationalDexNumber) }];
    }
}
