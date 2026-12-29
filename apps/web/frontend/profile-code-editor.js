import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/html/register.js';
import 'monaco-editor/languages/definitions/css/register.js';
import 'monaco-editor/editor/contrib/find/browser/findController.js';

export function mountCodeEditor(container, textarea, language, workerUrl, save) {
  globalThis.MonacoEnvironment = {
    getWorker() {
      return new Worker(workerUrl, { type: 'module', name: 'profile-code-editor' });
    },
  };
  container.hidden = false;
  const model = monaco.editor.createModel(textarea.value, language);
  const editor = monaco.editor.create(container, {
    model,
    theme: 'vs-dark',
    automaticLayout: true,
    wordWrap: 'on',
    minimap: { enabled: true, autohide: true },
    scrollBeyondLastLine: false,
    fontSize: 14,
    tabSize: 2,
    quickSuggestions: true,
  });
  const changed = editor.onDidChangeModelContent(() => {
    textarea.value = model.getValue();
  });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, save);
  textarea.hidden = true;
  return {
    setValue(value) {
      model.setValue(value);
      textarea.value = value;
    },
    setReadOnly(value) {
      editor.updateOptions({ readOnly: value });
    },
    dispose() {
      changed.dispose();
      editor.dispose();
      model.dispose();
    },
  };
}
