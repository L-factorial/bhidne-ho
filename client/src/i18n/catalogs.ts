import nehatterika from './locales/ne/hatterika.ts';
import enhatterika from './locales/en/hatterika.ts';
import enmoderation from './locales/en/moderation.ts';
import nemoderation from './locales/ne/moderation.ts';
import ensafety from './locales/en/safety.ts';
import nesafety from './locales/ne/safety.ts';
import endeletion from './locales/en/deletion.ts';
import nedeletion from './locales/ne/deletion.ts';
import enrecovery from './locales/en/recovery.ts';
import nerecovery from './locales/ne/recovery.ts';
import encommon from './locales/en/common.ts';
import necommon from './locales/ne/common.ts';
import enrooms from './locales/en/rooms.ts';
import nerooms from './locales/ne/rooms.ts';
import encallbreak from './locales/en/callbreak.ts';
import necallbreak from './locales/ne/callbreak.ts';
import enflush from './locales/en/flush.ts';
import neflush from './locales/ne/flush.ts';
import enmarriage from './locales/en/marriage.ts';
import nemarriage from './locales/ne/marriage.ts';
import enledger from './locales/en/ledger.ts';
import neledger from './locales/ne/ledger.ts';
import ensocial from './locales/en/social.ts';
import nesocial from './locales/ne/social.ts';
import enfeedback from './locales/en/feedback.ts';
import nefeedback from './locales/ne/feedback.ts';

export const uiCatalogs = {
  en: { hatterika: enhatterika, moderation: enmoderation, safety: ensafety, deletion: endeletion, recovery: enrecovery, common: encommon, rooms: enrooms, callbreak: encallbreak, flush: enflush, marriage: enmarriage, ledger: enledger, social: ensocial, feedback: enfeedback },
  ne: { hatterika: nehatterika, moderation: nemoderation, safety: nesafety, deletion: nedeletion, recovery: nerecovery, common: necommon, rooms: nerooms, callbreak: necallbreak, flush: neflush, marriage: nemarriage, ledger: neledger, social: nesocial, feedback: nefeedback },
};
export type UiKey = { [G in keyof typeof uiCatalogs.en]: `${G}.${keyof typeof uiCatalogs.en[G] & string}` }[keyof typeof uiCatalogs.en];
