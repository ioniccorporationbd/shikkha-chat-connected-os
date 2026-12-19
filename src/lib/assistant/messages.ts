/**
 * Copy for the customer "AI Assistant" panel (`/clientDashboard/assistant`).
 *
 * The panel is bilingual, like the rest of the client dashboard: the shell's
 * language switch picks BN or EN here. Nothing in this file is sent to the
 * model — the assistant's own instructions live server-side.
 */
export interface ClientAssistantCopy {
  pageTitle: string;
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyBody: string;
  suggestions: string[];
  placeholder: string;
  send: string;
  stop: string;
  thinking: string;
  you: string;
  assistant: string;
  clear: string;
  disclaimer: string;
  modelLabel: string;
  errorTitle: string;
  errorBody: string;
  notConfiguredTitle: string;
  notConfiguredBody: string;
  sessionExpired: string;
  attach: string;
  attachPhotos: string;
  attachFiles: string;
  uploadFromComputer: string;
  remove: string;
  attachments: string;
  attachTooMany: string;
  attachTooBig: string;
  attachFailed: string;
  voiceAsk: string;
  voiceListening: string;
  voiceUnsupported: string;
  voiceError: string;
  answerModeLabel: string;
  answerModeText: string;
  answerModeVoice: string;
  answerModeBoth: string;
  speakAnswer: string;
  stopSpeaking: string;
  copyAnswer: string;
  replayAnswer: string;
  copiedAnswer: string;
  micLangLabel: string;
  micLangAuto: string;
  micLangEn: string;
  micLangBn: string;
  voiceOptionsClose: string;
  voiceNoteLabel: string;
  voiceNotePlay: string;
  voiceNotePause: string;
  voiceNoteRemove: string;
  voiceNoteRecording: string;
  voiceNoteHint: string;
  liveVoiceStart: string;
  liveVoiceStop: string;
  liveVoiceUnsupported: string;
  voiceScreenTitle: string;
  voiceScreenBack: string;
  voicePhaseListening: string;
  voicePhaseThinking: string;
  voicePhaseSpeaking: string;
  voiceInterrupt: string;
  voiceTapToFinish: string;
  voiceTapToSend: string;
  liveCallYou: string;
  liveCallAssistant: string;
  liveCallMute: string;
  liveCallUnmute: string;
  liveCallEnd: string;
  liveCallSubListening: string;
  liveCallSubThinking: string;
  liveCallSubSpeaking: string;
  liveCallKeyboard: string;
  voiceEngineLabel: string;
  voiceEngineNeural: string;
  voiceEngineDevice: string;
  voicePrivacyNote: string;
}

const BN: ClientAssistantCopy = {
  pageTitle: "এআই অ্যাসিস্ট্যান্ট",
  heading: "এআই অ্যাসিস্ট্যান্ট",
  subtitle: "আপনার টিকেট, পেমেন্ট ও প্রস্তাবনা নিয়ে যেকোনো প্রশ্ন করুন — উত্তর আসবে আপনার নিজের তথ্য থেকেই।",
  emptyTitle: "কী জানতে চান?",
  emptyBody: "নিচে লিখে পাঠান, অথবা একটি প্রস্তাবিত প্রশ্নে ক্লিক করুন।",
  suggestions: [
    "আমার টিকেটগুলোর সর্বশেষ অবস্থা কী?",
    "আমার শেষ পেমেন্ট কত টাকা, কোন তারিখে?",
    "আমার প্রস্তাবনাগুলোর স্ট্যাটাস কী?",
  ],
  placeholder: "আপনার প্রশ্ন লিখুন…",
  send: "পাঠান",
  stop: "থামান",
  thinking: "উত্তর তৈরি হচ্ছে…",
  you: "আপনি",
  assistant: "এআই অ্যাসিস্ট্যান্ট",
  clear: "নতুন চ্যাট",
  disclaimer: "উত্তরগুলো আপনার একাউন্টের রেকর্ড থেকে তৈরি হয়। জরুরি বিষয়ে সহায়তা প্যানেল ব্যবহার করুন।",
  modelLabel: "মডেল",
  errorTitle: "উত্তর আনা যায়নি",
  errorBody: "আবার চেষ্টা করুন। সমস্যা থাকলে সহায়তা প্যানেলে টিকেট খুলুন।",
  notConfiguredTitle: "এআই অ্যাসিস্ট্যান্ট এখনো চালু হয়নি",
  notConfiguredBody: "সার্ভারে AI মডেল কনফিগার করা হলে এই চ্যাট কাজ করবে।",
  sessionExpired: "সেশন শেষ হয়েছে — আবার লগইন করুন।",
  attach: "ফাইল সংযুক্ত করুন",
  attachPhotos: "ছবি ও ফাইল যোগ করুন",
  attachFiles: "ফাইল যুক্ত করুন",
  uploadFromComputer: "কম্পিউটার থেকে আপলোড",
  remove: "সরান",
  attachments: "সংযুক্তি",
  attachTooMany: "সর্বোচ্চ ৫টি ফাইল সংযুক্ত করা যায়।",
  attachTooBig: "ফাইলটি ১০ MB-এর কম হতে হবে।",
  attachFailed: "ফাইল সংযুক্ত করা যায়নি — আবার চেষ্টা করুন।",
  voiceAsk: "ভয়েসে বলুন",
  voiceListening: "শুনছি… বলুন",
  voiceUnsupported: "এই ব্রাউজারে ভয়েস সমর্থিত নয়। Chrome বা Edge ব্যবহার করুন।",
  voiceError: "ভয়েস শোনা যায়নি — আবার চেষ্টা করুন।",
  answerModeLabel: "উত্তর কীভাবে চান?",
  answerModeText: "লেখা",
  answerModeVoice: "ভয়েস",
  answerModeBoth: "লেখা ও ভয়েস",
  speakAnswer: "উত্তর শুনুন",
  stopSpeaking: "পড়া থামান",
  copyAnswer: "কপি",
  replayAnswer: "আবার শুনুন",
  copiedAnswer: "কপি হয়েছে",
  micLangLabel: "মাইকের ভাষা",
  micLangAuto: "অটো",
  micLangEn: "English",
  micLangBn: "বাংলা",
  voiceOptionsClose: "ভয়েস অপশন বন্ধ করুন",
  voiceNoteLabel: "ভয়েস নোট",
  voiceNotePlay: "ভয়েস নোট শুনুন",
  voiceNotePause: "ভয়েস নোট থামান",
  voiceNoteRemove: "ভয়েস নোট মুছুন",
  voiceNoteRecording: "রেকর্ড হচ্ছে…",
  voiceNoteHint: "মাইকে চাপ দিয়ে বলুন — আপনার ভয়েস নোট তৈরি হবে",
  liveVoiceStart: "লাইভ ভয়েস কথোপকথন শুরু করুন",
  liveVoiceStop: "লাইভ ভয়েস কথোপকথন বন্ধ করুন",
  liveVoiceUnsupported: "এই ব্রাউজারে লাইভ ভয়েস সমর্থিত নয়",
  voiceScreenTitle: "লাইভ ভয়েস কথোপকথন",
  voiceScreenBack: "ভয়েস বন্ধ করুন",
  voicePhaseListening: "শুনছি… আপনার প্রশ্ন বলুন",
  voicePhaseThinking: "উত্তর তৈরি হচ্ছে…",
  voicePhaseSpeaking: "উত্তর শোনানো হচ্ছে — থামতে চাইলে “স্টপ” বলুন",
  voiceInterrupt: "উত্তর থামিয়ে নতুন প্রশ্ন করুন — “স্টপ” বলুন বা থামান চাপুন",
  voiceTapToFinish: "বলা শেষ হলে চাপুন",
  voiceTapToSend: "পাঠাতে চাপুন",
  liveCallYou: "আপনি (কথা বলছেন)",
  liveCallAssistant: "Shikkha Chat (উত্তর দিচ্ছে)",
  liveCallMute: "মাইক বন্ধ",
  liveCallUnmute: "মাইক চালু",
  liveCallEnd: "কথোপকথন শেষ",
  liveCallSubListening: "নিরিব্ধে কথা বলুন",
  liveCallSubThinking: "একটু অপেক্ষা করুন…",
  liveCallSubSpeaking: "থামাতে চাইলে অর্বে চাপুন",
  liveCallKeyboard: "লিখে জিজ্ঞাসা করুন",
  voiceEngineLabel: "ভয়েসের মান",
  voiceEngineNeural: "নিউরাল (স্বাভাবিক)",
  voiceEngineDevice: "ডিভাইস ভয়েস",
  voicePrivacyNote:
    "নিউরাল ভয়েসে লেখা সার্ভারে রূপান্তর হয়, কোথাও সংরক্ষণ করা হয় না। ডিভাইস ভয়েস পুরোপুরি ব্রাউজারেই থাকে।",
};

const EN: ClientAssistantCopy = {
  pageTitle: "AI Assistant",
  heading: "AI Assistant",
  subtitle: "Ask anything about your tickets, payments and proposals — answers come from your own records.",
  emptyTitle: "What would you like to know?",
  emptyBody: "Type a question below, or pick one of the suggestions.",
  suggestions: [
    "What is the latest status of my tickets?",
    "What was my last payment, and when?",
    "What is the status of my proposals?",
  ],
  placeholder: "Type your question…",
  send: "Send",
  stop: "Stop",
  thinking: "Thinking…",
  you: "You",
  assistant: "AI Assistant",
  clear: "New chat",
  disclaimer: "Answers are generated from your account records. For urgent issues, open a ticket in the help desk.",
  modelLabel: "Model",
  errorTitle: "Could not get an answer",
  errorBody: "Please try again. If it keeps failing, open a ticket in the help desk.",
  notConfiguredTitle: "The AI assistant is not available yet",
  notConfiguredBody: "Once an AI model is configured on the server, this chat will start working.",
  sessionExpired: "Your session expired — please sign in again.",
  attach: "Attach files",
  attachPhotos: "Add photos & files",
  attachFiles: "Add files",
  uploadFromComputer: "Upload from computer",
  remove: "Remove",
  attachments: "Attachments",
  attachTooMany: "You can attach up to 5 files.",
  attachTooBig: "File must be under 10 MB.",
  attachFailed: "Could not attach the file — please try again.",
  voiceAsk: "Speak",
  voiceListening: "Listening… speak now",
  voiceUnsupported: "Voice isn't supported in this browser. Use Chrome or Edge.",
  voiceError: "Couldn't hear that — please try again.",
  answerModeLabel: "How do you want the answer?",
  answerModeText: "Text",
  answerModeVoice: "Voice",
  answerModeBoth: "Text & voice",
  speakAnswer: "Listen to the answer",
  stopSpeaking: "Stop reading",
  copyAnswer: "Copy",
  replayAnswer: "Replay",
  copiedAnswer: "Copied",
  micLangLabel: "Microphone language",
  micLangAuto: "Auto",
  micLangEn: "English",
  micLangBn: "বাংলা",
  voiceOptionsClose: "Close voice options",
  voiceNoteLabel: "Voice note",
  voiceNotePlay: "Play voice note",
  voiceNotePause: "Pause voice note",
  voiceNoteRemove: "Remove voice note",
  voiceNoteRecording: "Recording…",
  voiceNoteHint: "Tap the mic and speak — your voice note will be created",
  liveVoiceStart: "Start live voice chat",
  liveVoiceStop: "Stop live voice chat",
  liveVoiceUnsupported: "Live voice is not supported in this browser",
  voiceScreenTitle: "Live voice conversation",
  voiceScreenBack: "End live voice",
  voicePhaseListening: "Listening… ask your question",
  voicePhaseThinking: "Thinking…",
  voicePhaseSpeaking: "Speaking — say “stop” to interrupt",
  voiceInterrupt: "Stop the answer and ask a new question — say “stop” or tap stop",
  voiceTapToFinish: "Tap when you're done asking",
  voiceTapToSend: "Tap to send",
  liveCallYou: "You (speaking)",
  liveCallAssistant: "Shikkha Chat (answering)",
  liveCallMute: "Mute mic",
  liveCallUnmute: "Unmute mic",
  liveCallEnd: "End conversation",
  liveCallSubListening: "Speak freely",
  liveCallSubThinking: "Please wait…",
  liveCallSubSpeaking: "Tap the orb to interrupt",
  liveCallKeyboard: "Type instead",
  voiceEngineLabel: "Voice quality",
  voiceEngineNeural: "Neural (natural)",
  voiceEngineDevice: "Device voice",
  voicePrivacyNote:
    "Neural voice converts text on the server without storing it. Device voice stays entirely in your browser.",
};

export function clientAssistantCopyFor(language: string): ClientAssistantCopy {
  return language === "en" ? EN : BN;
}

/**
 * Copy for the STAFF "AI Assistant" panel (`/userDashboard/assistant`).
 *
 * Same bilingual switching as the client panel; the questions the employee
 * asks are about their own leads, customers, attendance, expense claims,
 * payments, journal entries and proposals.
 */
export type StaffAssistantCopy = ClientAssistantCopy;

const STAFF_BN: StaffAssistantCopy = {
  pageTitle: "এআই অ্যাসিস্ট্যান্ট",
  heading: "এআই অ্যাসিস্ট্যান্ট",
  subtitle:
    "আপনার লিড, কাস্টমার, হাজিরা, এক্সপেন্স, পেমেন্ট, জার্নাল এন্ট্রি ও প্রস্তাবনা নিয়ে যেকোনো প্রশ্ন করুন — উত্তর আসবে আপনার নিজের রেকর্ড থেকেই।",
  emptyTitle: "কী জানতে চান?",
  emptyBody: "নিচে লিখে পাঠান, অথবা একটি প্রস্তাবিত প্রশ্নে ক্লিক করুন।",
  suggestions: [
    "আমার সাম্প্রতিক লিডগুলো কী কী?",
    "আজ আমার চেক-ইন অবস্থা কী?",
    "আমার শেষ পেমেন্ট এন্ট্রি কত টাকা, কোন তারিখে?",
    "আমার প্রস্তাবনাগুলোর স্ট্যাটাস কী?",
  ],
  placeholder: "আপনার প্রশ্ন লিখুন…",
  send: "পাঠান",
  stop: "থামান",
  thinking: "উত্তর তৈরি হচ্ছে…",
  you: "আপনি",
  assistant: "এআই অ্যাসিস্ট্যান্ট",
  clear: "নতুন চ্যাট",
  disclaimer: "উত্তরগুলো আপনার নিজের রেকর্ড থেকে তৈরি হয়। জরুরি বিষয়ে সংশ্লিষ্ট প্যানেল ব্যবহার করুন।",
  modelLabel: "মডেল",
  errorTitle: "উত্তর আনা যায়নি",
  errorBody: "আবার চেষ্টা করুন। সমস্যা থাকলে সিস্টেম টিমকে জানান।",
  notConfiguredTitle: "এআই অ্যাসিস্ট্যান্ট এখনো চালু হয়নি",
  notConfiguredBody: "সার্ভারে AI মডেল কনফিগার করা হলে এই চ্যাট কাজ করবে।",
  sessionExpired: "সেশন শেষ হয়েছে — আবার লগইন করুন।",
  attach: "ফাইল সংযুক্ত করুন",
  attachPhotos: "ছবি ও ফাইল যোগ করুন",
  attachFiles: "ফাইল যুক্ত করুন",
  uploadFromComputer: "কম্পিউটার থেকে আপলোড",
  remove: "সরান",
  attachments: "সংযুক্তি",
  attachTooMany: "সর্বোচ্চ ৫টি ফাইল সংযুক্ত করা যায়।",
  attachTooBig: "ফাইলটি ১০ MB-এর কম হতে হবে।",
  attachFailed: "ফাইল সংযুক্ত করা যায়নি — আবার চেষ্টা করুন।",
  voiceAsk: "ভয়েসে বলুন",
  voiceListening: "শুনছি… বলুন",
  voiceUnsupported: "এই ব্রাউজারে ভয়েস সমর্থিত নয়। Chrome বা Edge ব্যবহার করুন।",
  voiceError: "ভয়েস শোনা যায়নি — আবার চেষ্টা করুন।",
  answerModeLabel: "উত্তর কীভাবে চান?",
  answerModeText: "লেখা",
  answerModeVoice: "ভয়েস",
  answerModeBoth: "লেখা ও ভয়েস",
  speakAnswer: "উত্তর শুনুন",
  stopSpeaking: "পড়া থামান",
  copyAnswer: "কপি",
  replayAnswer: "আবার শুনুন",
  copiedAnswer: "কপি হয়েছে",
  micLangLabel: "মাইকের ভাষা",
  micLangAuto: "অটো",
  micLangEn: "English",
  micLangBn: "বাংলা",
  voiceOptionsClose: "ভয়েস অপশন বন্ধ করুন",
  voiceNoteLabel: "ভয়েস নোট",
  voiceNotePlay: "ভয়েস নোট শুনুন",
  voiceNotePause: "ভয়েস নোট থামান",
  voiceNoteRemove: "ভয়েস নোট মুছুন",
  voiceNoteRecording: "রেকর্ড হচ্ছে…",
  voiceNoteHint: "মাইকে চাপ দিয়ে বলুন — আপনার ভয়েস নোট তৈরি হবে",
  liveVoiceStart: "লাইভ ভয়েস কথোপকথন শুরু করুন",
  liveVoiceStop: "লাইভ ভয়েস কথোপকথন বন্ধ করুন",
  liveVoiceUnsupported: "এই ব্রাউজারে লাইভ ভয়েস সমর্থিত নয়",
  voiceScreenTitle: "লাইভ ভয়েস কথোপকথন",
  voiceScreenBack: "ভয়েস বন্ধ করুন",
  voicePhaseListening: "শুনছি… আপনার প্রশ্ন বলুন",
  voicePhaseThinking: "উত্তর তৈরি হচ্ছে…",
  voicePhaseSpeaking: "উত্তর শোনানো হচ্ছে — থামতে চাইলে “স্টপ” বলুন",
  voiceInterrupt: "উত্তর থামিয়ে নতুন প্রশ্ন করুন — “স্টপ” বলুন বা থামান চাপুন",
  voiceTapToFinish: "বলা শেষ হলে চাপুন",
  voiceTapToSend: "পাঠাতে চাপুন",
  liveCallYou: "আপনি (কথা বলছেন)",
  liveCallAssistant: "Shikkha Chat (উত্তর দিচ্ছে)",
  liveCallMute: "মাইক বন্ধ",
  liveCallUnmute: "মাইক চালু",
  liveCallEnd: "কথোপকথন শেষ",
  liveCallSubListening: "নিরিব্ধে কথা বলুন",
  liveCallSubThinking: "একটু অপেক্ষা করুন…",
  liveCallSubSpeaking: "থামাতে চাইলে অর্বে চাপুন",
  liveCallKeyboard: "লিখে জিজ্ঞাসা করুন",
  voiceEngineLabel: "ভয়েসের মান",
  voiceEngineNeural: "নিউরাল (স্বাভাবিক)",
  voiceEngineDevice: "ডিভাইস ভয়েস",
  voicePrivacyNote:
    "নিউরাল ভয়েসে লেখা সার্ভারে রূপান্তর হয়, কোথাও সংরক্ষণ করা হয় না। ডিভাইস ভয়েস পুরোপুরি ব্রাউজারেই থাকে।",
};

const STAFF_EN: StaffAssistantCopy = {
  pageTitle: "AI Assistant",
  heading: "AI Assistant",
  subtitle:
    "Ask anything about your leads, customers, attendance, expense claims, payments, journal entries and proposals — answers come from your own records.",
  emptyTitle: "What would you like to know?",
  emptyBody: "Type a question below, or pick one of the suggestions.",
  suggestions: [
    "What are my latest leads?",
    "What is my check-in state today?",
    "What was my last payment entry, and when?",
    "What is the status of my proposals?",
  ],
  placeholder: "Type your question…",
  send: "Send",
  stop: "Stop",
  thinking: "Thinking…",
  you: "You",
  assistant: "AI Assistant",
  clear: "New chat",
  disclaimer: "Answers are generated from your own records. For urgent issues, use the relevant panel.",
  modelLabel: "Model",
  errorTitle: "Could not get an answer",
  errorBody: "Please try again. If it keeps failing, let the system team know.",
  notConfiguredTitle: "The AI assistant is not available yet",
  notConfiguredBody: "Once an AI model is configured on the server, this chat will start working.",
  sessionExpired: "Your session expired — please sign in again.",
  attach: "Attach files",
  attachPhotos: "Add photos & files",
  attachFiles: "Add files",
  uploadFromComputer: "Upload from computer",
  remove: "Remove",
  attachments: "Attachments",
  attachTooMany: "You can attach up to 5 files.",
  attachTooBig: "File must be under 10 MB.",
  attachFailed: "Could not attach the file — please try again.",
  voiceAsk: "Speak",
  voiceListening: "Listening… speak now",
  voiceUnsupported: "Voice isn't supported in this browser. Use Chrome or Edge.",
  voiceError: "Couldn't hear that — please try again.",
  answerModeLabel: "How do you want the answer?",
  answerModeText: "Text",
  answerModeVoice: "Voice",
  answerModeBoth: "Text & voice",
  speakAnswer: "Listen to the answer",
  stopSpeaking: "Stop reading",
  copyAnswer: "Copy",
  replayAnswer: "Replay",
  copiedAnswer: "Copied",
  micLangLabel: "Microphone language",
  micLangAuto: "Auto",
  micLangEn: "English",
  micLangBn: "বাংলা",
  voiceOptionsClose: "Close voice options",
  voiceNoteLabel: "Voice note",
  voiceNotePlay: "Play voice note",
  voiceNotePause: "Pause voice note",
  voiceNoteRemove: "Remove voice note",
  voiceNoteRecording: "Recording…",
  voiceNoteHint: "Tap the mic and speak — your voice note will be created",
  liveVoiceStart: "Start live voice chat",
  liveVoiceStop: "Stop live voice chat",
  liveVoiceUnsupported: "Live voice is not supported in this browser",
  voiceScreenTitle: "Live voice conversation",
  voiceScreenBack: "End live voice",
  voicePhaseListening: "Listening… ask your question",
  voicePhaseThinking: "Thinking…",
  voicePhaseSpeaking: "Speaking — say “stop” to interrupt",
  voiceInterrupt: "Stop the answer and ask a new question — say “stop” or tap stop",
  voiceTapToFinish: "Tap when you're done asking",
  voiceTapToSend: "Tap to send",
  liveCallYou: "You (speaking)",
  liveCallAssistant: "Shikkha Chat (answering)",
  liveCallMute: "Mute mic",
  liveCallUnmute: "Unmute mic",
  liveCallEnd: "End conversation",
  liveCallSubListening: "Speak freely",
  liveCallSubThinking: "Please wait…",
  liveCallSubSpeaking: "Tap the orb to interrupt",
  liveCallKeyboard: "Type instead",
  voiceEngineLabel: "Voice quality",
  voiceEngineNeural: "Neural (natural)",
  voiceEngineDevice: "Device voice",
  voicePrivacyNote:
    "Neural voice converts text on the server without storing it. Device voice stays entirely in your browser.",
};

export function staffAssistantCopyFor(language: string): StaffAssistantCopy {
  return language === "en" ? STAFF_EN : STAFF_BN;
}