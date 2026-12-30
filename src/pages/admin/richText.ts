import { getById } from '../../utils/dom';
import { sanitizeProductHtml } from '../../utils/sanitize';

type FormatAction = 'bold' | 'italic' | 'list' | 'br';

export interface RichTextController {
  reset(): void;
}

interface SelectionEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const EMPTY_PREVIEW_MESSAGE = 'Sin contenido para previsualizar.';
const LIST_TEMPLATE_ITEM = 'Elemento';

function applyFormat(
  value: string,
  start: number,
  end: number,
  action: FormatAction,
): SelectionEdit {
  const before = value.slice(0, start);
  const selected = value.slice(start, end);
  const after = value.slice(end);

  if (action === 'bold' || action === 'italic') {
    const tag = action === 'bold' ? 'strong' : 'em';
    const open = `<${tag}>`;
    const close = `</${tag}>`;
    const nextValue = `${before}${open}${selected}${close}${after}`;
    const innerStart = start + open.length;
    return {
      value: nextValue,
      selectionStart: innerStart,
      selectionEnd: innerStart + selected.length,
    };
  }

  if (action === 'br') {
    const inserted = `${selected}<br />`;
    const caret = start + inserted.length;
    return {
      value: `${before}${inserted}${after}`,
      selectionStart: caret,
      selectionEnd: caret,
    };
  }

  const lines = selected
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:[-*•])\s+/, ''))
    .filter((line) => line.length > 0);

  if (lines.length > 0) {
    const listHtml = `<ul>\n${lines.map((line) => `<li>${line}</li>`).join('\n')}\n</ul>`;
    const caret = start + listHtml.length;
    return {
      value: `${before}${listHtml}${after}`,
      selectionStart: caret,
      selectionEnd: caret,
    };
  }

  const prefix = '<ul>\n<li>';
  const suffix = '</li>\n</ul>';
  const template = `${prefix}${LIST_TEMPLATE_ITEM}${suffix}`;
  const itemStart = start + prefix.length;
  return {
    value: `${before}${template}${after}`,
    selectionStart: itemStart,
    selectionEnd: itemStart + LIST_TEMPLATE_ITEM.length,
  };
}

function createToolbarButton(
  action: FormatAction,
  glyph: string,
  label: string,
  title: string,
  glyphClass?: string,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rich-tool-btn';
  button.dataset.richAction = action;
  button.title = title;

  const glyphEl = document.createElement('span');
  glyphEl.className = glyphClass ? `rich-tool-glyph ${glyphClass}` : 'rich-tool-glyph';
  glyphEl.setAttribute('aria-hidden', 'true');
  glyphEl.textContent = glyph;

  const labelEl = document.createElement('span');
  labelEl.textContent = label;

  button.append(glyphEl, labelEl);
  return button;
}

function enhanceRichTextField(textareaId: string, fieldLabel: string): RichTextController {
  const textarea = getById<HTMLTextAreaElement>(textareaId);
  const existingWrapper = textarea.closest('.rich-editor');
  const wrapper = existingWrapper ?? document.createElement('div');
  if (!existingWrapper) {
    wrapper.className = 'rich-editor';
    textarea.parentNode?.insertBefore(wrapper, textarea);
    wrapper.appendChild(textarea);
  }

  const toolbar = document.createElement('div');
  toolbar.className = 'rich-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', `Formato de ${fieldLabel}`);

  const boldBtn = createToolbarButton('bold', 'B', 'Negrita', 'Negrita (<strong>)', 'rich-glyph-bold');
  const italicBtn = createToolbarButton('italic', 'I', 'Cursiva', 'Cursiva (<em>)', 'rich-glyph-italic');
  const listBtn = createToolbarButton('list', '•', 'Lista', 'Lista con viñetas (<ul><li>)');
  const brBtn = createToolbarButton('br', '↵', 'Salto de línea', 'Salto de línea (<br />)');
  const formatButtons = [boldBtn, italicBtn, listBtn, brBtn];

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'rich-tool-btn rich-tool-preview';
  previewBtn.dataset.richAction = 'preview';
  previewBtn.setAttribute('aria-pressed', 'false');
  previewBtn.textContent = 'Vista previa';

  toolbar.append(...formatButtons, previewBtn);

  const preview = document.createElement('div');
  preview.className = 'rich-preview';
  preview.setAttribute('role', 'region');
  preview.setAttribute('aria-label', `Vista previa de ${fieldLabel}`);
  preview.hidden = true;

  wrapper.insertBefore(toolbar, textarea);
  textarea.insertAdjacentElement('afterend', preview);

  let previewing = false;

  const renderPreview = (): void => {
    const html = sanitizeProductHtml(textarea.value);
    if (html) {
      preview.innerHTML = html;
      preview.classList.remove('is-empty');
    } else {
      preview.replaceChildren();
      const empty = document.createElement('p');
      empty.className = 'rich-preview-empty';
      empty.textContent = EMPTY_PREVIEW_MESSAGE;
      preview.appendChild(empty);
      preview.classList.add('is-empty');
    }
  };

  const setPreviewMode = (next: boolean, focusTextarea: boolean): void => {
    previewing = next;
    previewBtn.setAttribute('aria-pressed', String(previewing));
    formatButtons.forEach((btn) => {
      btn.disabled = previewing;
    });
    textarea.hidden = previewing;
    preview.hidden = !previewing;

    if (previewing) {
      renderPreview();
    } else {
      preview.replaceChildren();
      preview.classList.remove('is-empty');
      if (focusTextarea) textarea.focus();
    }
  };

  formatButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (previewing) return;
      const action = btn.dataset.richAction as FormatAction | undefined;
      if (!action) return;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? start;
      const next = applyFormat(textarea.value, start, end, action);
      textarea.value = next.value;
      textarea.focus();
      textarea.setSelectionRange(next.selectionStart, next.selectionEnd);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });

  previewBtn.addEventListener('click', () => {
    setPreviewMode(!previewing, previewing);
  });

  return {
    reset(): void {
      setPreviewMode(false, false);
    },
  };
}

export function setupProductRichText(): RichTextController {
  const editors = [
    enhanceRichTextField('pDescription', 'Descripción'),
    enhanceRichTextField('pCharacteristics', 'Características técnicas'),
  ];

  return {
    reset(): void {
      editors.forEach((editor) => editor.reset());
    },
  };
}
