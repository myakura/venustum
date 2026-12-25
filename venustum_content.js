'use strict';

/**
 * @file content script for Venustum
 */

const EXTENSION_ID = 'venustum';
const MAX_LOOKUP_LENGTH = 50;
const LOOKUP_TERM_PATTERN = /^[A-Za-z]+(?:['’-][A-Za-z]+)*(?:\s+[A-Za-z]+(?:['’-][A-Za-z]+)*){0,2}$/;

const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

// ============================================================================
// Types
// ============================================================================

/**
 * @typedef {Object} SavedEntry
 * @property {string} id
 * @property {string} word
 * @property {string} sentence
 * @property {string} definition
 * @property {string} partOfSpeech
 * @property {string} phonetic
 * @property {string} sourceUrl
 * @property {string} sourceTitle
 * @property {number} createdAt
 */

/**
 * @typedef {Object} DictionaryResponse
 * @property {string} word
 * @property {string} phonetic
 * @property {Meaning[]} meanings
 */

/**
 * @typedef {Object} Meaning
 * @property {string} partOfSpeech
 * @property {Definition[]} definitions
 */

/**
 * @typedef {Object} Definition
 * @property {string} definition
 * @property {string} example
 */

// ============================================================================
// State
// ============================================================================

/** @type {string | null} */
let currentWord = null;
/** @type {Range | null} */
let currentRange = null;
/** @type {HTMLElement | null} */
let highlightElement = null;
/** @type {HTMLElement | null} */
let popupElement = null;

// ============================================================================
// Sentence Extraction
// ============================================================================

/**
 * Extracts the sentence containing the given range using Intl.Segmenter.
 * @param {Range} range
 * @returns {string}
 */
function extractSentence(range) {
	const container = range.commonAncestorContainer;
	const parent = container.nodeType === Node.TEXT_NODE 
		? container.parentElement 
		: container;
	
	if (!parent) {
		return range.toString().trim();
	}
	
	const text = parent.textContent || '';
	const selectedText = range.toString();
	
	if (!text || !selectedText) {
		return selectedText.trim();
	}
	
	const segments = sentenceSegmenter.segment(text);
	
	for (const { segment } of segments) {
		if (segment.includes(selectedText)) {
			return segment.trim();
		}
	}
	
	return selectedText.trim();
}

// ============================================================================
// Highlighting
// ============================================================================

/**
 * Highlights the range containing the selected text.
 * @returns {boolean} True if highlight was created successfully
 */
function highlightRange(range) {
	clearHighlight();
	
	try {
		highlightElement = document.createElement('span');
		highlightElement.className = `${EXTENSION_ID}-highlight`;
		highlightElement.style.anchorName = '--venustum-selection';
		
		range.surroundContents(highlightElement);
		currentRange = range;
		return true;
	} catch (error) {
		console.log(`${EXTENSION_ID}: cannot surround contents`);
		highlightElement = null;
		return false;
	}
}

/**
 * Clears the current highlight.
 */
function clearHighlight() {
	if (highlightElement && highlightElement.parentNode) {
		const parent = highlightElement.parentNode;
		while (highlightElement.firstChild) {
			parent.insertBefore(highlightElement.firstChild, highlightElement);
		}
		parent.removeChild(highlightElement);
	}
	highlightElement = null;
	currentRange = null;
}

// ============================================================================
// Popup UI
// ============================================================================

/**
 * Creates and shows the explanation popup.
 * @param {string} word
 * @param {string} sentence
 * @param {DictionaryResponse | null} definition
 * @param {boolean} hasAnchor
 * @param {'idle' | 'loading' | 'loaded'} [lookupState='idle']
 */
function showPopup(word, sentence, definition, hasAnchor, lookupState = 'idle') {
	hidePopup();
	
	popupElement = document.createElement('div');
	popupElement.className = `${EXTENSION_ID}-popup${hasAnchor ? '' : '-fallback'}`;
	popupElement.setAttribute('popover', 'auto');
	popupElement.innerHTML = createPopupContent(word, sentence, definition, lookupState);
	
	popupElement.addEventListener('toggle', (event) => {
		if (event.newState === 'closed') {
			clearHighlight();
			currentWord = null;
		}
	});
	
	document.body.appendChild(popupElement);
	popupElement.showPopover();
	
	addPopupEventListeners(popupElement, word, sentence, definition);
}

/**
 * Creates the popup HTML content.
 * @param {string} word
 * @param {string} sentence
 * @param {DictionaryResponse | null} definition
 * @param {'idle' | 'loading' | 'loaded'} [lookupState='idle']
 * @returns {string}
 */
function createPopupContent(word, sentence, definition, lookupState = 'idle') {
	const escapedWord = escapeHtml(word);
	const escapedSentence = escapeHtml(sentence);
	
	let definitionHtml = '';
	const canLookup = normalizeLookupTerm(word) !== null;
	if (lookupState === 'idle') {
		definitionHtml = canLookup
			? `<button class="${EXTENSION_ID}-lookup-btn" type="button">Look up definition</button>`
			: `<p class="${EXTENSION_ID}-popup-loading">Definition lookup is available for short English terms.</p>`;
	} else if (lookupState === 'loading') {
		definitionHtml = `<p class="${EXTENSION_ID}-popup-loading">Loading definition...</p>`;
	} else {
		definitionHtml = `<p class="${EXTENSION_ID}-popup-loading">No definition found.</p>`;
	}
	
	if (definition) {
		definitionHtml = definition.meanings.map(meaning => {
			const defs = meaning.definitions.slice(0, 2).map((def, i) => {
				let html = `<div class="${EXTENSION_ID}-popup-def">
					<span class="${EXTENSION_ID}-popup-def-num">${i + 1}.</span> ${escapeHtml(def.definition)}
				</div>`;
				if (def.example) {
					html += `<div class="${EXTENSION_ID}-popup-example">
						"${escapeHtml(def.example)}"
					</div>`;
				}
				return html;
			}).join('');
			
			return `<div class="${EXTENSION_ID}-popup-meaning">
				<span class="${EXTENSION_ID}-popup-pos">${escapeHtml(meaning.partOfSpeech)}</span>
				${defs}
			</div>`;
		}).join('');
	}
	
	const phonetic = definition?.phonetic || '';
	
	return `
		<div class="${EXTENSION_ID}-popup-header">
			<span class="${EXTENSION_ID}-popup-word">${escapedWord}</span>
			${phonetic ? `<span class="${EXTENSION_ID}-popup-phonetic">${escapeHtml(phonetic)}</span>` : ''}
		</div>
		<div class="${EXTENSION_ID}-popup-definitions">
			${definitionHtml}
		</div>
		<div class="${EXTENSION_ID}-popup-sentence">
			${escapedSentence}
		</div>
		<div class="${EXTENSION_ID}-popup-actions">
			<button class="${EXTENSION_ID}-save-btn" type="button">Save to vocabulary</button>
			<button class="${EXTENSION_ID}-close-btn" type="button">Close</button>
		</div>
	`;
}

/**
 * Adds event listeners to popup elements.
 * @param {HTMLElement} popup
 * @param {string} word
 * @param {string} sentence
 * @param {DictionaryResponse | null} definition
 */
function addPopupEventListeners(popup, word, sentence, definition) {
	const lookupBtn = popup.querySelector(`.${EXTENSION_ID}-lookup-btn`);
	const saveBtn = popup.querySelector(`.${EXTENSION_ID}-save-btn`);
	const closeBtn = popup.querySelector(`.${EXTENSION_ID}-close-btn`);
	
	if (lookupBtn) {
		lookupBtn.addEventListener('click', async (event) => {
			if (!event.isTrusted) return;
			if (popupElement !== popup || currentWord !== word) return;
			const lookupTerm = normalizeLookupTerm(word);
			if (!lookupTerm) return;
			popup.innerHTML = createPopupContent(word, sentence, null, 'loading');
			addPopupEventListeners(popup, word, sentence, null);
			
			const fetched = await fetchDefinition(lookupTerm.toLowerCase());
			if (popupElement === popup && currentWord === word) {
				popup.innerHTML = createPopupContent(word, sentence, fetched, 'loaded');
				addPopupEventListeners(popup, word, sentence, fetched);
			}
		});
	}
	
	if (saveBtn) {
		saveBtn.addEventListener('click', async (event) => {
			if (!event.isTrusted) return;
			saveBtn.disabled = true;
			const saved = await saveEntry(word, sentence, definition);
			saveBtn.textContent = saved ? 'Saved!' : 'Already saved';
		});
	}
	
	if (closeBtn) {
		closeBtn.addEventListener('click', (event) => {
			if (!event.isTrusted) return;
			popup.hidePopover();
		});
	}
}

/**
 * Hides and removes the popup.
 */
function hidePopup() {
	if (popupElement) {
		if (popupElement.matches(':popover-open')) {
			popupElement.hidePopover();
		}
		if (popupElement.parentNode) {
			popupElement.parentNode.removeChild(popupElement);
		}
	}
	popupElement = null;
}

// ============================================================================
// Data Operations
// ============================================================================

/**
 * Saves an entry to storage.
 * @param {string} word
 * @param {string} sentence
 * @param {DictionaryResponse | null} definition
 */
async function saveEntry(word, sentence, definition) {
	/** @type {SavedEntry} */
	const entry = {
		id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
		word: word,
		sentence: sentence,
		definition: definition?.meanings[0]?.definitions[0]?.definition || '',
		partOfSpeech: definition?.meanings[0]?.partOfSpeech || '',
		phonetic: definition?.phonetic || '',
		sourceUrl: location.href,
		sourceTitle: document.title,
		createdAt: Date.now(),
	};
	
	try {
		const response = await chrome.runtime.sendMessage({
			action: 'save-entry',
			entry: entry,
		});
		
		if (response?.success) {
			console.log(`${EXTENSION_ID}: entry saved`, entry.id);
			return true;
		}
		return false;
	} catch (error) {
		console.error(`${EXTENSION_ID}: failed to save entry`, error);
		return false;
	}
}

/**
 * Fetches definition from dictionary API via background script.
 * @param {string} word
 * @returns {Promise<DictionaryResponse | null>}
 */
async function fetchDefinition(word) {
	try {
		const response = await chrome.runtime.sendMessage({
			action: 'fetch-definition',
			word: word,
		});
		return response?.definition || null;
	} catch (error) {
		console.error(`${EXTENSION_ID}: failed to fetch definition`, error);
		return null;
	}
}

// ============================================================================
// Utilities
// ============================================================================

/**
 * Escapes HTML special characters.
 * @param {string} str
 * @returns {string}
 */
function escapeHtml(str) {
	const div = document.createElement('div');
	div.textContent = str;
	return div.innerHTML;
}

/**
 * Validates and normalizes a selected English word or short phrase for lookup.
 * @param {string} rawText
 * @returns {string | null}
 */
function normalizeLookupTerm(rawText) {
	if (!rawText || /[\r\n]/.test(rawText)) return null;
	const normalized = rawText.trim().replace(/\s+/g, ' ');
	if (!normalized || normalized.length > MAX_LOOKUP_LENGTH) return null;
	if (!LOOKUP_TERM_PATTERN.test(normalized)) return null;
	return normalized;
}

/**
 * Gets the selected text from a selection event.
 * Any non-empty selection can be saved locally; external lookup is gated separately.
 * @param {Selection} selection
 * @returns {{text: string, range: Range} | null}
 */
function getSelectionInfo(selection) {
	if (!selection || selection.rangeCount === 0) return null;
	
	const range = selection.getRangeAt(0);
	const text = range.toString().trim();
	
	if (!text) return null;
	
	return { text, range };
}

// ============================================================================
// Event Handlers
// ============================================================================

let isProcessingSelection = false;
let isPointerDown = false;
let pendingSelectionInfo = null;
let lastPopupTime = 0;

/**
 * Handles text selection.
 */
async function handleSelection() {
	if (isProcessingSelection) return;
	isProcessingSelection = true;
	
	try {
		const selection = window.getSelection();
		const info = getSelectionInfo(selection);
		
		if (!info) {
			if (Date.now() - lastPopupTime > 300) {
				hidePopup();
				clearHighlight();
				currentWord = null;
			}
			pendingSelectionInfo = null;
			return;
		}
		
		if (info.text === currentWord) return;
		
		if (isPointerDown) {
			pendingSelectionInfo = info;
			return;
		}
		
		await showSelectionPopup(info);
	} finally {
		isProcessingSelection = false;
	}
}

/**
 * Shows popup for the given selection info without sending any external request
 * until the user explicitly requests a definition lookup.
 * @param {{text: string, range: Range}} info
 */
function showSelectionPopup(info) {
	currentWord = info.text;
	lastPopupTime = Date.now();
	const sentence = extractSentence(info.range);
	
	const hasAnchor = highlightRange(info.range.cloneRange());
	
	showPopup(info.text, sentence, null, hasAnchor, 'idle');
}

// ============================================================================
// Initialization
// ============================================================================

/**
 * Initializes the content script.
 */
function initialize() {
	let selectionTimeout = null;
	let popupTimeout = null;
	
	document.addEventListener('pointerdown', () => {
		isPointerDown = true;
		if (popupTimeout) clearTimeout(popupTimeout);
	});
	
	document.addEventListener('pointerup', () => {
		isPointerDown = false;
		
		if (pendingSelectionInfo) {
			const info = pendingSelectionInfo;
			popupTimeout = setTimeout(() => {
				if (pendingSelectionInfo === info) {
					pendingSelectionInfo = null;
					showSelectionPopup(info);
				}
			}, 80);
		}
	});
	
	document.addEventListener('selectionchange', () => {
		if (selectionTimeout) clearTimeout(selectionTimeout);
		selectionTimeout = setTimeout(handleSelection, 50);
	});
	
	console.log(`${EXTENSION_ID}: content script loaded`);
}

initialize();
