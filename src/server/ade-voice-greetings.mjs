export function savedVoiceGreeting(text) {
  return /^(早呀|早啊|早安|早上好[呀啊早]?)[！!。\s]*$/u.test(text.trim())
    ? '早呀，今天感觉怎么样？'
    : null;
}
