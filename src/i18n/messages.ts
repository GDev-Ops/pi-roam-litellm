import { litellm } from "../../plugin.ts";
import { bg } from "./bg.ts";
import { de } from "./de.ts";
import { deAT, deCH } from "./de-regions.ts";
import { en } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { it } from "./it.ts";
import { nl } from "./nl.ts";
import { pl } from "./pl.ts";
import { pt } from "./pt.ts";

// English declares the keys and is Chord's final fallback. Register the regional tags
// for Pi's Language picker, inheriting German in one place. Chord also follows the
// locale's base chain for tags a device or another catalog supplies.
export const catalogs = {
  en,
  fr,
  de,
  it,
  pl,
  es,
  pt,
  nl,
  bg,
  "de-AT": { ...de, ...deAT },
  "de-CH": { ...de, ...deCH },
};

export const messages = litellm.messages(catalogs);
export const translations = messages.translations;
