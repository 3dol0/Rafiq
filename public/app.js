import { GeminiCall } from '/gemini.js';
import { normalizeGeminiKey } from '/gemini-key.js';
import { sample, sampleNotes, speakSample } from '/sample.js';

const pdfRuntime = '/vendor/pdfjs-5.4.624/';
const sampleDocument = { numPages: sample.length };
const $ = (id) => document.getElementById(id);
const canvas = $('slide');
const editor = $('notes');
const numbers = new Intl.NumberFormat('ar-EG');
const maxFileSize = 40 * 1024 * 1024;
const confirmNext =
  /^(?:(?:اه|ايوه|تمام|طب|اوكي|ماشي|يلا|okay|yes) )?(?:كمل(?: شرح)?|اكمل|نكمل|اللي بعد(?:ه|ها)|التالي|next(?: slide| page)?|continue|go on|اه|ايوه|ماشي|yes)$/i;
const nextSlide =
  /^(?:(?:(?:اقلب|قلب|اعمل|افتح|هات|روح|انقل|انتقل|ودينا|كمل) )?(?:علي |الي )?(?:ال|لل)(?:سلايد|شريحه|صفحه) (?:اللي بعد(?:ه|ها)|التاليه?|الجايه?)|(?:اقلب|قلب) (?:السلايد|الشريحه|الصفحه))$/;
const previousSlide =
  /^(?:(?:ارجع|افتح|هات|روح|انقل|ودينا) )?(?:علي |الي )?(?:ال|لل)(?:سلايد|شريحه|صفحه) (?:اللي قبل(?:ه|ها)|السابقه?)$|^(?:السابق|previous(?: slide| page)?|go back)$/i;
const states = {
  idle: 'جاهز للمذاكرة',
  connecting: 'بنوصل المكالمة…',
  waiting: 'مستني ردّك',
  thinking: 'بيجهّز الرد…',
  speaking: 'رفيق بيتكلم',
  listening: 'رفيق بيسمعك',
};

let lecture = null;
let page = 1;
let extracted = '';
let loading = false;
let visitorKey = '';
let mode;
let client;
let muted = false;
let phase = 'idle';
let draft;
let sampleToken = 0;
let practicePage = 0;

function normalize(text) {
  return text
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function notice(text, play = false) {
  const box = $('notice');
  box.hidden = !text;
  box.textContent = text || '';
  if (!play) return;
  const button = document.createElement('button');
  button.className = 'text-button';
  button.textContent = 'تشغيل الصوت';
  button.onclick = async () => {
    try {
      await $('remote-audio').play();
      notice('');
    } catch {
      notice('الصوت لسه متوقف في المتصفح.', true);
    }
  };
  box.append(' ', button);
}

function sync() {
  const waiting = phase === 'waiting';
  const canPage = lecture && !loading && phase !== 'connecting';
  $('prev').disabled = !canPage || page <= 1;
  $('next').disabled = !canPage || page >= lecture?.pdf.numPages;
  $('expand').disabled = loading || !lecture;
  $('upload').disabled = loading;
  $('solve-page').hidden = mode !== 'live';
  $('solve-page').disabled = !waiting || loading;
  $('open-key').disabled = Boolean(mode);
  $('open-key').querySelector('span').textContent = visitorKey ? 'غيّر مفتاح Gemini' : 'مفتاح Gemini';
  $('key-remove').hidden = !visitorKey;
  $('key-demo').hidden = !lecture?.sample || Boolean(mode);
  $('start-call').disabled = !lecture || loading;
  $('start-call').hidden = Boolean(mode);
  $('end-call').hidden = !mode;
  $('mute').hidden = mode !== 'live' || phase === 'connecting';
  $('mute').setAttribute('aria-pressed', String(muted));
  $('mute')
    .querySelector('use')
    .setAttribute('href', muted ? '#icon-mic' : '#icon-mic-off');
  $('mute').querySelector('span').textContent = muted ? 'افتح المايك' : 'اكتم المايك';
  $('continue').hidden = !mode || !waiting || loading || page >= lecture?.pdf.numPages;
  $('message').disabled = !mode || !waiting || loading;
  $('send-message').disabled = $('message').disabled;
  $('call-status').textContent = states[phase];
  $('status-dot').dataset.phase = phase;
  $('mode-hint').textContent =
    mode === 'sample'
      ? 'محاضرة تجريبية · الرد بالكتابة · الصوت حسب أصوات الجهاز'
      : visitorKey
        ? 'Gemini Live · المكالمة بتستخدم مفتاحك'
        : 'المكالمة تحتاج مفتاح Gemini من مشروع Free Tier بتاعك';
}

function setPhase(value) {
  phase = value;
  sync();
}

function persistNotes() {
  try {
    localStorage.setItem('rafeeq.notes.' + lecture.id, JSON.stringify(lecture.notes));
    $('save-state').querySelector('span').textContent = 'اتحفظت على الجهاز';
    return true;
  } catch {
    $('save-state').querySelector('span').textContent = 'التخزين مش متاح · نزّل النوتس';
    return false;
  }
}

function readNotes(id) {
  try {
    const stored = JSON.parse(localStorage.getItem('rafeeq.notes.' + id));
    if (stored && typeof stored === 'object') return stored;
  } catch {
    // The editor stays usable if browser storage is blocked.
  }
  return id === 'sample' ? { ...sampleNotes } : {};
}

function appendNote(text, slide = page) {
  if (typeof text !== 'string' || !text.trim() || !lecture) return false;
  if (!Number.isInteger(slide) || slide < 1 || slide > lecture.pdf.numPages) return false;
  const previous = lecture.notes[slide] || '';
  const addition = text.trim().slice(0, 2400);
  if (previous.split('\n\n').includes(addition)) return true;
  const next = [previous, addition].filter(Boolean).join('\n\n');
  if (next.length > editor.maxLength) return false;
  lecture.notes[slide] = next;
  if (page === slide) editor.value = next;
  persistNotes();
  $('export').disabled = false;
  return true;
}

async function latestFile(value) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('rafeeq', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('app');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Browser storage is busy.'));
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', value === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('app');
      const request = value === undefined ? store.get('lecture') : store.put(value, 'lecture');
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function render(pdf, number) {
  if (pdf === sampleDocument) {
    const picture = new Image();
    picture.src = '/sample-slides/v1/' + number + '.webp';
    await picture.decode();
    return { picture, text: sample[number - 1].english };
  }
  const pdfPage = await pdf.getPage(number);
  const natural = pdfPage.getViewport({ scale: 1 });
  const viewport = pdfPage.getViewport({ scale: 1570 / Math.max(natural.width, natural.height) });
  const picture = document.createElement('canvas');
  picture.width = Math.ceil(viewport.width);
  picture.height = Math.ceil(viewport.height);
  const results = await Promise.all([
    pdfPage.render({ canvasContext: picture.getContext('2d', { alpha: false }), viewport }).promise,
    pdfPage.getTextContent().catch(() => ({ items: [] })),
  ]);
  return { picture, text: results[1].items.map((item) => item.str || '').join(' ') };
}

function showPage(number, result) {
  page = number;
  extracted = result.text;
  canvas.width = result.picture.width;
  canvas.height = result.picture.height;
  canvas.getContext('2d').drawImage(result.picture, 0, 0);
  canvas.hidden = false;
  canvas.setAttribute(
    'aria-label',
    'سلايد ' + numbers.format(page) + ' من ' + numbers.format(lecture.pdf.numPages),
  );
  $('slide-status').hidden = true;
  $('page-count').textContent = page + ' / ' + lecture.pdf.numPages;
  $('progress').max = lecture.pdf.numPages;
  $('progress').value = page;
  $('notes-page').textContent = 'سلايد ' + numbers.format(page);
  editor.disabled = false;
  editor.value = lecture.notes[page] || '';
  $('export').disabled = !Object.values(lecture.notes).some((text) => text.trim());
  try {
    localStorage.setItem('rafeeq.page.' + lecture.id, String(page));
  } catch {
    /* Session still works. */
  }
}

function setLoading(value) {
  loading = value;
  $('document-view').setAttribute('aria-busy', String(value));
  sync();
}

async function load(file) {
  if (loading) return false;
  if (file && (!file.size || file.size > maxFileSize)) {
    notice('اختار ملف PDF حجمه لحد ٤٠ ميجابايت.');
    return false;
  }
  stopCall();
  notice('');
  setLoading(true);
  if (lecture) notice('بنفتح المحاضرة…');
  let task;
  try {
    let pdf = sampleDocument;
    let id = 'sample';
    if (file) {
      const [data, { getDocument, GlobalWorkerOptions }] = await Promise.all([
        file.arrayBuffer(),
        import(pdfRuntime + 'pdf.min.mjs'),
      ]);
      const digest = await crypto.subtle.digest('SHA-256', data);
      id = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
      GlobalWorkerOptions.workerSrc = pdfRuntime + 'pdf.worker.min.mjs';
      task = getDocument({
        data,
        cMapUrl: pdfRuntime + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: pdfRuntime + 'standard_fonts/',
        wasmUrl: pdfRuntime + 'wasm/',
        iccUrl: pdfRuntime + 'iccs/',
        isEvalSupported: false,
      });
      task.onPassword = () => {
        void task.destroy();
      };
      pdf = await task.promise;
    }
    let remembered = 1;
    try {
      remembered = Number(localStorage.getItem('rafeeq.page.' + id)) || 1;
    } catch {
      /* Start on page 1. */
    }
    remembered = Math.max(1, Math.min(Math.trunc(remembered), pdf.numPages));
    const result = await render(pdf, remembered);
    const previous = lecture;
    lecture = {
      pdf,
      id,
      name: file ? file.name.replace(/\.pdf$/i, '') : 'How Memory Works',
      sample: !file,
      notes: readNotes(id),
    };
    $('lecture-name').textContent = lecture.name;
    $('lecture-label').textContent = file ? 'ملف PDF' : 'محاضرة تجريبية';
    $('load-sample').hidden = !file;
    $('transcript').replaceChildren($('chat-empty'));
    $('chat-empty').hidden = false;
    draft = null;
    notice('');
    showPage(remembered, result);
    if (previous) void previous.pdf.destroy?.();
    return true;
  } catch {
    if (task && !task.destroyed) void task.destroy();
    const message = file
      ? 'ما قدرتش أفتح الملف. اتأكد إنه PDF سليم ومن غير كلمة سر.'
      : 'المحاضرة التجريبية ما فتحتش. جرّب تحدّث الصفحة أو ارفع محاضرتك.';
    if (!lecture) $('slide-status').textContent = message;
    else notice(message);
    return false;
  } finally {
    setLoading(false);
  }
}

async function goTo(number, explain = false) {
  if (!lecture || loading || number < 1 || number > lecture.pdf.numPages || page === number)
    return false;
  const current = mode;
  setLoading(true);
  try {
    const result = await render(lecture.pdf, number);
    showPage(number, result);
    practicePage = 0;
    if (explain && current && current === mode) explainSlide();
    return true;
  } catch {
    notice('ما قدرتش أفتح السلايد. جرّب تاني.');
    return false;
  } finally {
    setLoading(false);
  }
}

function addBubble(role, text) {
  $('chat-empty').hidden = true;
  const box = document.createElement('div');
  box.className = 'bubble ' + role;
  const name = document.createElement('strong');
  name.textContent = role === 'user' ? 'إنت' : 'رفيق';
  const body = document.createElement('p');
  body.dir = 'auto';
  body.textContent = text;
  box.append(name, body);
  const transcript = $('transcript');
  transcript.append(box);
  transcript.scrollTop = transcript.scrollHeight;
  return body;
}

function subtitle(text, done) {
  if (text && !draft) draft = addBubble('assistant', text);
  if (draft) draft.textContent = text;
  $('transcript').scrollTop = $('transcript').scrollHeight;
  if (done) draft = null;
}

function showTab(tab) {
  for (const name of ['notes', 'chat']) {
    $(name + '-tab').setAttribute('aria-selected', String(name === tab));
    $(name + '-tab').tabIndex = name === tab ? 0 : -1;
    $(name + '-panel').hidden = name !== tab;
  }
  if (tab === 'chat') $('transcript').scrollTop = $('transcript').scrollHeight;
}

function sampleResponse(english, arabic) {
  const token = ++sampleToken;
  addBubble('assistant', [english, arabic].filter(Boolean).join('\n\n'));
  showTab('chat');
  setPhase('speaking');
  speakSample(english, arabic, (hasArabic) => {
    if (token !== sampleToken || mode !== 'sample') return;
    if (!hasArabic)
      notice('الصوت العربي التجريبي محتاج صوت عربي على الجهاز. تقدر تقرأ الشرح وترد في المحادثة.');
    setPhase('waiting');
  });
}

function explainSlide() {
  if (mode === 'sample') {
    const item = sample[page - 1];
    if (!lecture.notes[page]) appendNote(item.arabic);
    sampleResponse(item.english, item.arabic + ' أكمل؟ في نقطة تحب نفصّلها؟');
  } else if (client) {
    client.explainSlide(page, lecture.pdf.numPages, extracted, canvas);
  }
}

async function handleTurn(text, spoken = false) {
  if (!spoken) addBubble('user', text);
  const command = normalize(text)
    .replace(/^(?:يا رفيق|رفيق) /, '')
    .replace(/^(?:لو سمحت|ممكن) /, '')
    .replace(/ (?:لو سمحت|بقي)$/, '');
  if (previousSlide.test(command)) {
    await goTo(page - 1, true);
    return;
  }
  if (confirmNext.test(command) || nextSlide.test(command)) {
    if (await goTo(page + 1, true)) return;
    if (page !== lecture.pdf.numPages) return setPhase('waiting');
    if (mode === 'sample')
      return sampleResponse('', 'دي آخر سلايد. تحب نراجع النوتس أو أختبرك على الجزئية دي؟');
    client.text(
      'App update: the learner has reached the end of the lecture. Tell them and offer a review.',
    );
    return;
  }
  if (mode === 'sample') {
    const item = sample[page - 1];
    if (/اكتب|نوت|note/i.test(command)) {
      appendNote(item.example);
      return sampleResponse('', 'ضفت المثال في النوتس. تحب نكمّل؟');
    }
    if (/اختبر|اسال|سوال|quiz/i.test(command)) {
      practicePage = page;
      return sampleResponse('', item.question);
    }
    if (practicePage === page) {
      practicePage = 0;
      return sampleResponse(
        '',
        (item.answer.test(command) ? 'تمام! ' : 'خليني أوضحها. ') + item.feedback + ' نكمّل؟',
      );
    }
    if (/ترجم|translate/i.test(command)) return sampleResponse(item.english, item.arabic + ' واضح كده؟');
    if (/مثال|وضح|اشرح|مش فاهم|example/i.test(command))
      return sampleResponse('', item.example + ' واضح كده؟');
    return sampleResponse(
      '',
      'في التجربة دي تقدر تقول «اديني مثال»، «اكتب في النوتس»، «اختبرني»، أو «كمّل».',
    );
  }
  if (!spoken) client.text(text);
}

function stopCall() {
  if (!mode) return;
  mode = null;
  muted = false;
  sampleToken++;
  window.speechSynthesis?.cancel();
  client?.close();
  client = null;
  practicePage = 0;
  draft = null;
  setPhase('idle');
}

async function startCall() {
  if (!lecture || loading || mode) return;
  notice('');
  showCallError('');
  if (!visitorKey) return openKeyDialog();
  mode = 'live';
  setPhase('connecting');
  const connection = new GeminiCall({
    audio: $('remote-audio'),
    phase: setPhase,
    transcript: subtitle,
    learnerTranscript: (text) => addBubble('user', text),
    note: appendNote,
    issue: notice,
    userTurn: (text) => handleTurn(text, true),
    lost: () => {
      stopCall();
      showCallError('المكالمة اتقطعت. تقدر تبدأ تاني من السلايد الحالي.');
    },
  });
  client = connection;
  try {
    await connection.connect(visitorKey);
    if (client !== connection) return;
    explainSlide();
  } catch (error) {
    if (client !== connection) return;
    stopCall();
    showCallError(error.message || 'تعذّر تشغيل المكالمة. جرّب تاني.');
  }
}

function showCallError(text) {
  const message = $('call-error');
  message.textContent = text;
  message.hidden = !text;
}

const keyDialog = $('key-dialog');
const keyField = $('key-value');
function openKeyDialog() {
  keyField.value = '';
  keyField.removeAttribute('aria-invalid');
  $('key-error').hidden = true;
  keyDialog.showModal();
  keyField.focus();
}

$('open-key').onclick = openKeyDialog;
$('key-close').onclick = () => keyDialog.close();
keyDialog.addEventListener('close', () => {
  keyField.value = '';
});
$('key-form').onsubmit = (event) => {
  event.preventDefault();
  const key = normalizeGeminiKey(keyField.value);
  if (!key) {
    keyField.setAttribute('aria-invalid', 'true');
    $('key-error').textContent = 'انسخ قيمة المفتاح من زر Copy في Google AI Studio والصقها هنا.';
    $('key-error').hidden = false;
    keyField.focus();
    return;
  }
  visitorKey = key;
  keyField.value = '';
  keyDialog.close();
  notice('');
  showCallError('');
  sync();
};
$('key-remove').onclick = () => {
  visitorKey = '';
  keyDialog.close();
  sync();
};
$('key-demo').onclick = () => {
  if (!lecture?.sample || loading || mode) return;
  keyDialog.close();
  mode = 'sample';
  explainSlide();
};

$('notes-tab').onclick = () => showTab('notes');
$('chat-tab').onclick = () => showTab('chat');
document.querySelector('[role=tablist]').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const chooseNotes = event.key === 'Home' || (event.key !== 'End' && event.target.id === 'chat-tab');
  const tab = chooseNotes ? 'notes' : 'chat';
  showTab(tab);
  $(tab + '-tab').focus();
});

$('upload').onclick = () => $('file-input').click();
$('file-input').onchange = async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (file && (await load(file))) {
    try {
      await latestFile(file);
    } catch {
      notice('الملف مفتوح. التخزين مقفول، فهتحتاج ترفعه تاني لو قفلت الصفحة.');
    }
  }
};
$('load-sample').onclick = async () => {
  if (await load(null)) {
    try {
      await latestFile(null);
    } catch {
      /* The sample remains available from the toolbar. */
    }
  }
};
$('prev').onclick = () => void goTo(page - 1, Boolean(mode));
$('next').onclick = $('continue').onclick = () => void goTo(page + 1, Boolean(mode));
$('start-call').onclick = () => void startCall();
$('solve-page').onclick = () => {
  if (mode !== 'live' || phase !== 'waiting' || loading) return;
  addBubble('user', 'حل المسألة اللي في السلايد خطوة بخطوة.');
  try {
    client.text(
      'عايز أحل المسألة اللي في السلايد الحالي. اشرح المعطيات والمطلوب وطريقة الحل بالمصري، وامشي خطوة بخطوة واحفظ الطريقة في النوتس. لو فيه أكتر من مسألة اسألني أقصد أنهي واحدة، ولو مفيش مسألة اطلب مني نصها.',
    );
  } catch (error) {
    showCallError(error.message);
  }
};
$('end-call').onclick = () => {
  stopCall();
  notice('');
  showCallError('');
};
$('mute').onclick = () => {
  muted = !muted;
  client?.mute(muted);
  sync();
};
$('message-form').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('message').value.trim();
  if (!text || !mode || phase !== 'waiting') return;
  $('message').value = '';
  try {
    await handleTurn(text);
  } catch {
    notice('تعذّر الرد. جرّب تاني.');
    setPhase('waiting');
  }
};
$('expand').onclick = () => {
  const zoom = $('zoomed-slide');
  zoom.width = canvas.width;
  zoom.height = canvas.height;
  zoom.getContext('2d').drawImage(canvas, 0, 0);
  $('zoom-dialog').showModal();
};
$('zoom-close').onclick = () => $('zoom-dialog').close();
editor.oninput = () => {
  lecture.notes[page] = editor.value;
  persistNotes();
  $('export').disabled = !Object.values(lecture.notes).some((text) => text.trim());
};
$('export').onclick = () => {
  const notes = Object.entries(lecture.notes)
    .filter(([, text]) => text.trim())
    .map(([number, text]) => 'سلايد ' + number + '\r\n' + text.replace(/\n/g, '\r\n'))
    .join('\r\n\r\n────────\r\n\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob(['\uFEFF' + lecture.name + '\r\n\r\n' + notes], { type: 'text/plain;charset=utf-8' }),
  );
  link.download = lecture.name + ' - notes.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
window.addEventListener('pagehide', () => {
  visitorKey = '';
  keyField.value = '';
  stopCall();
});
window.addEventListener('pageshow', sync);
let restoreTimer;
const savedFile = await Promise.race([
  latestFile().catch(() => null),
  new Promise((resolve) => {
    restoreTimer = setTimeout(() => resolve(null), 1500);
  }),
]);
clearTimeout(restoreTimer);
if (!(await load(savedFile)) && savedFile) await load(null);
