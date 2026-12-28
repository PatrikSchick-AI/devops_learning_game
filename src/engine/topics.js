// Téma kurzu očima simulátoru: které příkazy si přináší a které v něm nejsou. Zapisuje ho sem course.js, příkazy tak nemusí znát obsah lekcí.
const topics = new Map();

export const addTopic = (topic) => { for (const { id } of topic.lessons) topics.set(id, topic); };
/** Téma lekce, která je zrovna otevřená. Mimo kurz null. */
export const topicOf = (S) => topics.get(S.course?.lesson) ?? null;
