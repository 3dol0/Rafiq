export const sampleNotes = {
  1: 'Encoding — تحويل المعلومة لشكل نقدر نفتكره.\n\nStorage — الاحتفاظ بالمعلومة مع الوقت.\n\nRetrieval — استرجاع المعلومة وقت ما نحتاجها.',
};

export const sample = [
  {
    english: 'Memory lets us take in information, retain it, and bring it back when we need it.',
    arabic:
      'الذاكرة بتخلينا ناخد معلومة، نحتفظ بيها، ونرجع نستخدمها. بص على التلات مربعات: Encoding يعني تحويل المعلومة لشكل نقدر نفتكره. Storage يعني الاحتفاظ بيها. وRetrieval يعني استرجاعها وقت ما نحتاجها.',
    example:
      'مثلًا، اتعلمت كلمة جديدة بالإنجليزي وربطتها بصورة. ده Encoding. لما تفتكرها تاني يوم وإنت بتتكلم، ده Retrieval.',
    question: 'لو افتكرت كلمة اتعلمتها امبارح عشان تستخدمها النهارده، اسم الخطوة دي إيه؟',
    answer: /استرجاع|retrieval/i,
    feedback: 'اسمها Retrieval، يعني استرجاع المعلومة اللي كنت محتفظ بيها.',
  },
  {
    english: 'Working memory keeps information available while you use it.',
    arabic:
      'الذاكرة العاملة بتخليك ماسك المعلومة في دماغك طول ما إنت بتستخدمها. زي لما تسمع رقم تليفون وتفضّل تردّده لحد ما تكتبه.',
    example: 'لو حد سألك سؤال تاني وإنت بتحاول تفتكر الرقم، ممكن تنسى حتة منه لأن انتباهك اتقسم.',
    question: 'إيه اللي ممكن يحصل لو حد كلمك وإنت بتحاول تفتكر رقم التليفون؟',
    answer: /تنسى|انسى|اتشتت|اتلخبط/i,
    feedback: 'ممكن تنسى جزء من الرقم، لأن انتباهك كان مشغول بحاجتين في نفس الوقت.',
  },
  {
    english: 'Try to recall an idea before checking your notes.',
    arabic:
      'تمرين الاسترجاع إنك تحاول تفتكر الفكرة بنفسك الأول. اقفل النوتس، جاوب من ذاكرتك، وبعدين افتحها وشوف إيه اللي ناقص.',
    example:
      'اقفل النوتس وحاول تكتب أسماء التلات خطوات بتوع أول سلايد. بعد ما تكتبهم، افتح السلايد وقارن إجابتك.',
    question: 'قبل ما تفتح النوتس، تعمل إيه في تمرين الاسترجاع؟',
    answer: /افتكر|اتذكر|اجاوب|استرجع|احاول/i,
    feedback: 'حاول تفتكر الفكرة أو تجاوب من ذاكرتك، وبعد كده قارن بالنوتس.',
  },
];

export function speakSample(english, arabic, done) {
  if (!window.speechSynthesis) return done(false);
  window.speechSynthesis.cancel();
  const voices = window.speechSynthesis.getVoices();
  // Local system voices keep the example usable on a machine without an API key.
  const arabicVoice = voices.find(
    (voice) => voice.localService && voice.lang.toLowerCase().startsWith('ar'),
  );
  const englishVoice = voices.find(
    (voice) => voice.localService && voice.lang.toLowerCase().startsWith('en'),
  );
  const parts = [];
  if (english && englishVoice) parts.push([english, englishVoice]);
  if (arabic && arabicVoice) parts.push([arabic, arabicVoice]);
  if (!parts.length) return done(false);
  for (const [index, [text, voice]] of parts.entries()) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voice.lang;
    utterance.voice = voice;
    utterance.rate = 0.95;
    if (index === parts.length - 1) {
      utterance.onend = () => done(Boolean(arabicVoice));
      utterance.onerror = () => done(false);
    }
    window.speechSynthesis.speak(utterance);
  }
}
