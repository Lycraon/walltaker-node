import { Controller } from '@hotwired/stimulus';

const root = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/';
const sources = [
  ['highlight.min.js', 'sha384-F/bZzf7p3Joyp5psL90p/p89AZJsndkSoGwRpXcZhleCWhd8SnRuoYo4d0yirjJp'],
  ['languages/cpp.min.js', 'sha384-pF0kkJHJ7iLK/GTjymCseh94/WcMBVV6C9lKk2HdA+dut+ACEizCpQbrzWE4fpfv'],
  ['languages/python.min.js', 'sha384-FWJTgPmIGm1+zpNhubuHRC/ulS1UK7hAZ7qiUUmKD8yGfPcn5ZXYBd2qRgi6L8Tu'],
  ['languages/javascript.min.js', 'sha384-44q2s9jxk8W5N9gAB0yn7UYLi9E2oVw8eHyaTZLkDS3WuZM/AttkAiVj6JoZuGS4'],
  ['languages/http.min.js', 'sha384-wt2eEhJoUmjz8wmTq0k9WvI19Pumi9/h7B87i0wc7QMYwnCJ0dcuyfcYo/ui1M6t'],
];
let loading;
function highlighter() {
  return (loading ||= (async () => {
    for (const [file, integrity] of sources) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = root + file;
        script.integrity = integrity;
        script.crossOrigin = 'anonymous';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Code highlighting unavailable'));
        document.head.append(script);
      });
    }
    return window.hljs;
  })().catch((error) => {
    loading = null;
    throw error;
  }));
}
export default class extends Controller {
  async connect() {
    try {
      const hljs = await highlighter();
      if (!this.element.isConnected) return;
      this.element
        .querySelectorAll('pre code:not([data-highlighted])')
        .forEach((element) => hljs.highlightElement(element));
    } catch {
      // The guide remains readable when the optional CDN is unavailable.
    }
  }
}
