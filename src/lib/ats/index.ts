export { countWords, normalizeText, phraseKey, tokenize } from "./normalize";
export { expandVariants } from "./synonyms";
export { findKeyword, indexText, productLikeKeyword, samePhrase, snippetAround, trustedVariant, type KeywordHit, type KeywordQuery } from "./match";
export {
  contactLine,
  coverLetterBody,
  coverLetterToPlainText,
  dateRange,
  profileToPlainText,
  resumeToPlainText,
  resumeZones,
} from "./text";
export { finalizeKeywords, MAX_KEYWORDS, type RawKeyword } from "./keywords";
export { gapKeywords, isVerbatimQuote, matchProfileKeywords, mergeMatches, usableKeywords } from "./matchProfile";
export { CATEGORY_WEIGHTS, coverageFor, isEnglish, scoreResume, type ScoreOptions } from "./score";
export { careerYears, checkCoverLetterIntegrity, checkIntegrity, dateKey, extractNumbers, type IntegrityOptions } from "./integrity";
