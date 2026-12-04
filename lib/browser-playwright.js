import { t as assertNever } from "./backlinks-types-C6425y97.js";
import { n as BrowserError } from "./browser-CWfIzmxl.js";
import z from "@deepseek-ai/schemastery";
import { dshCachePath, dshHomePath } from "@deepseek-ai/dsh-home-paths";
import { chromium, errors } from "playwright-core";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
// lib/types/host/browser-playwright/interactive.js
const VISIBLE_CONTROLS_SCRIPT = String.raw`(() => {
  const probe = 'a[href],button,iframe,summary,input[type=submit],input[type=button],input[type=image],[role=button],[role=link]';
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const roots = [document];
  const candidates = [];
  let passwordFields = 0, emailFields = 0, forms = 0, emailLinks = 0;

  for (let i = 0; i < roots.length; i++) {
    for (const el of roots[i].querySelectorAll('*')) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
      if (el.matches('input[type=password]')) passwordFields++;
      if (el.matches('input[type=email],input[name*="email" i],input[id*="email" i]')) emailFields++;
      if (el.matches('form')) forms++;
      if (el.matches('a[href^="mailto:" i]')) emailLinks++;
      // A script-driven logo link may have neither href nor an ARIA role.
      if (el.matches(probe) || el.localName === 'a') candidates.push(el);
    }
  }

  function unique(el, selector) {
    if (selector !== clean(selector)) return false;
    try {
      // Playwright CSS pierces open shadow roots, so check the whole locator scope.
      return roots.every(root => {
        const matches = root.querySelectorAll(selector);
        return root === el.getRootNode()
          ? matches.length === 1 && matches[0] === el
          : matches.length === 0;
      });
    } catch {
      return false;
    }
  }

  function selectorFor(el) {
    if (el.id) {
      const byId = '#' + CSS.escape(el.id);
      if (unique(el, byId)) return byId;
    }
    const classes = Array.from(el.classList).filter(name => /^[-_a-zA-Z][\w-]*$/.test(name)).slice(0, 3);
    if (classes.length) {
      const byClass = el.localName + '.' + classes.map(name => CSS.escape(name)).join('.');
      if (unique(el, byClass)) return byClass;
    }
    let path = '';
    for (let node = el, depth = 0; node && depth < 4; node = node.parentElement, depth++) {
      const tag = node.localName;
      const siblings = Array.from(node.parentNode.children).filter(sibling => sibling.localName === tag);
      const segment = siblings.length > 1 ? tag + ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')' : tag;
      path = path ? segment + ' > ' + path : segment;
      if (unique(el, path)) return path;
    }
    return '';
  }

  const controls = [];
  let truncated = false;
  for (const el of candidates) {
    if (el.disabled === true || el.matches(':disabled')) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || parseFloat(style.opacity) < 0.05) continue;
    const background = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/i.exec(style.backgroundImage);
    if (!el.matches(probe) && !background) continue;
    if (controls.length === 300) {
      truncated = true;
      break;
    }

    const attr = name => el.getAttribute(name);
    const tag = el.localName;
    const inputType = tag === 'input' ? el.type : '';
    const image = tag === 'img' || inputType === 'image' ? el : el.querySelector('img');
    controls.push({
      tag: clean(tag), role: clean(attr('role')), inputType: clean(inputType),
      text: clean(el.innerText) || clean(el.textContent),
      // Button captions are useful; live form values can contain credentials.
      value: tag === 'button' || /^(submit|button|image)$/.test(inputType) ? clean(attr('value')) : '',
      ariaLabel: clean(attr('aria-label')), title: clean(attr('title')), alt: clean(attr('alt')),
      imageAlt: clean(image?.getAttribute('alt')), imageSrc: clean(image?.getAttribute('src')),
      href: clean(attr('href')), src: clean(attr('src')), id: clean(el.id), classes: clean(attr('class')),
      data: clean(Array.from(el.attributes)
        .filter(({ name }) => /^data-.*(?:provider|service|oauth|auth|login|signin|sign-in|action|testid|name|label|idp|sso)/i.test(name))
        .map(({ name, value }) => name + '=' + clean(value)).join(' ')),
      background: clean(background?.[1] ?? background?.[2] ?? background?.[3]),
      formAction: clean((el.form ?? el.closest('form'))?.getAttribute('action')),
      selector: selectorFor(el),
      x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
      inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
      hasImage: !!image, hasSvg: tag === 'svg' || !!el.querySelector('svg'),
    });
  }
  return { controls, passwordFields, emailFields, forms, emailLinks, truncated };
})()`;
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readString(value) {
	return typeof value === "string" ? value.trim() : "";
}
function readNumber(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function readBoolean(value) {
	return value === true;
}
function parseControlReport(report) {
	const data = isRecord(report) ? report : {};
	const controls = [];
	for (const row of Array.isArray(data.controls) ? data.controls : []) {
		if (!isRecord(row)) continue;
		const tag = readString(row.tag);
		if (!tag) continue;
		controls.push({
			tag,
			role: readString(row.role),
			inputType: readString(row.inputType),
			text: readString(row.text),
			value: readString(row.value),
			ariaLabel: readString(row.ariaLabel),
			title: readString(row.title),
			alt: readString(row.alt),
			imageAlt: readString(row.imageAlt),
			imageSrc: readString(row.imageSrc),
			href: readString(row.href),
			src: readString(row.src),
			id: readString(row.id),
			classes: readString(row.classes),
			data: readString(row.data),
			background: readString(row.background),
			formAction: readString(row.formAction),
			selector: readString(row.selector),
			x: readNumber(row.x),
			y: readNumber(row.y),
			inViewport: readBoolean(row.inViewport),
			hasImage: readBoolean(row.hasImage),
			hasSvg: readBoolean(row.hasSvg)
		});
	}
	return {
		controls,
		passwordFields: readNumber(data.passwordFields),
		emailFields: readNumber(data.emailFields),
		forms: readNumber(data.forms),
		emailLinks: readNumber(data.emailLinks),
		truncated: readBoolean(data.truncated)
	};
}
const PROVIDERS = {
	google: /\bgoogle\b|googleapis|gstatic|googleusercontent|accounts\.google|\bgsi\b|gsi\/button|g\.co\//,
	facebook: /\bfacebook\b|fb-login|fbconnect|\bfb\b/,
	github: /\bgithub\b/,
	apple: /\bapple\b|appleid|signin\.apple/,
	microsoft: /\bmicrosoft\b|live\.com|outlook|msal|\bazure(ad)?\b/,
	"x-twitter": /\btwitter\b|\bx\.com\b|\btwitter\.com\b/,
	discord: /\bdiscord\b/,
	linkedin: /\blinkedin\b/,
	amazon: /\bamazon\b|amazoncognito/,
	steam: /\bsteam\b/,
	twitch: /\btwitch\b/,
	yahoo: /\byahoo\b/,
	wordpress: /wordpress\.com/,
	reddit: /\breddit\b/,
	tiktok: /\btiktok\b/,
	telegram: /\btelegram\b/
};
const AUTH_PATTERN = /\b(?:sign[ -]?(?:in|up|on)|log[ -]?(?:in|on)|continue|oauth|authori[sz]e|sso|auth|connect|callback|gsi|provider|idp)\b/;
const AUTH_URL_PATTERN = /oauth|openid|authori[sz]e|sso|\bauth\b|\/auth|login|signin|sign-in|connect|gsi|callback/;
const NON_AUTH_URL_PATTERN = /play\.google\.com|plus\.google\.com|\/share(?:\/|[?#\s]|$)|sharer|intent\/tweet|\/maps\//;
const EMAIL_SIGN_IN = {
	provider: "email-password",
	strength: "auth"
};
function evidenceText(...fields) {
	return fields.map((field) => {
		try {
			return decodeURIComponent(field);
		} catch {
			return field;
		}
	}).join(" ").toLowerCase().replace(/_/g, "-");
}
function readSignIn(control) {
	if (control.inputType === "password") return EMAIL_SIGN_IN;
	const labelled = evidenceText(control.text, control.value, control.ariaLabel, control.title, control.alt, control.imageAlt, control.imageSrc, control.id, control.classes, control.data, control.background);
	const linked = evidenceText(control.href, control.src, control.formAction);
	if (NON_AUTH_URL_PATTERN.test(linked)) return void 0;
	const authLabel = AUTH_PATTERN.test(labelled);
	const haystack = labelled + " " + linked;
	const provider = Object.entries(PROVIDERS).find(([, pattern]) => pattern.test(haystack))?.[0];
	if (provider !== void 0) {
		if (authLabel || AUTH_URL_PATTERN.test(linked)) return {
			provider,
			strength: "auth"
		};
		if ([
			"button",
			"summary",
			"input"
		].includes(control.tag) || control.role === "button" || !control.text && (control.hasImage || control.hasSvg || control.background)) return {
			provider,
			strength: "provider"
		};
		return;
	}
	if (authLabel && /\bemail\b/.test(evidenceText(control.text, control.value, control.ariaLabel, control.title))) return EMAIL_SIGN_IN;
}
function renderPageControls(title, report) {
	const counts = /* @__PURE__ */ new Map();
	const lines = report.controls.map((control, index) => {
		const signIn = readSignIn(control);
		if (signIn) counts.set(signIn.provider, (counts.get(signIn.provider) ?? 0) + 1);
		const type = control.tag === "iframe" ? "iframe" : control.tag === "a" || control.role === "link" ? "link" : control.tag;
		const label = control.text || control.value || control.imageAlt || control.alt || control.ariaLabel || control.title;
		const fields = [
			`#${index + 1} ${type}`,
			label ? JSON.stringify(label) : control.hasImage || control.hasSvg || control.background ? "(icon only)" : "",
			signIn ? `signin=${signIn.provider}${signIn.strength === "provider" ? "?" : ""}` : "",
			control.selector ? `css=${quote(control.selector)}` : "",
			`xy=${control.x},${control.y}${control.inViewport ? "" : " (scroll first)"}`
		];
		for (const [key, value] of Object.entries({
			alt: control.imageAlt || control.alt,
			aria: control.ariaLabel,
			title: control.title,
			href: control.href,
			src: control.src || control.imageSrc,
			id: control.id,
			cls: control.classes,
			bg: control.background,
			form: control.formAction
		})) if (value) fields.push(`${key}=${quote(value)}`);
		if (control.data) fields.push(/^data-[\w-]+=[^\s"]+$/i.test(control.data) ? control.data : `data=${quote(control.data)}`);
		return fields.filter(Boolean).join(" ");
	});
	const fieldCount = (count) => count ? `yes ×${count}` : "no";
	const stats = [
		`${report.forms} ${report.forms === 1 ? "form" : "forms"}`,
		`password field: ${fieldCount(report.passwordFields)}`,
		`email field: ${fieldCount(report.emailFields)}`,
		`mailto links: ×${report.emailLinks}`
	];
	return [
		`interactive: ${report.controls.length} visible controls on ${title.trim() ? JSON.stringify(title.trim()) : "(untitled)"} (${stats.join(", ")})`,
		`sign-in candidates: ${Array.from(counts, ([provider, count]) => `${provider} ×${count}`).join(", ") || "none"}`,
		...lines
	].join("\n");
}
function quote(value) {
	return /[\s"]/.test(value) ? JSON.stringify(value) : value;
}
// lib/types/host/browser-playwright/page-registry.js
/**
* In-memory page lifecycle for one browser session: which pages are open, who opened them,
* when each was last used, and which are parked for a human. Pure state with no Playwright
* calls, so the recycling policy is unit-testable; `PlaywrightSession` performs the closes.
*/
/** A working page untouched for this long is recycled. */
const IDLE_PAGE_MS = 6e5;
/** A page parked for a human is kept at most this long. */
const HELD_PAGE_TTL_MS = 864e5;
var PageRegistry = class {
	records = /* @__PURE__ */ new Map();
	byPage = /* @__PURE__ */ new WeakMap();
	busy = /* @__PURE__ */ new WeakSet();
	get heldCount() {
		let count = 0;
		for (const record of this.records.values()) if (record.heldSince !== void 0) count += 1;
		return count;
	}
	/** Latest last-used time across open pages; 0 when none is open. */
	get lastUsedAt() {
		let latest = 0;
		for (const record of this.records.values()) latest = Math.max(latest, record.lastUsedAt);
		return latest;
	}
	get(name) {
		const record = this.records.get(name);
		if (record === void 0) return void 0;
		if (!record.page.isClosed()) return record;
		this.forget(record.page);
	}
	recordFor(page) {
		return this.byPage.get(page);
	}
	names() {
		return [...this.records.keys()];
	}
	/** Register `page` under `name`. A physical page keeps one name: a later explicit name replaces an auto one. */
	bind(name, page, now, openerName) {
		const named = this.records.get(name);
		if (named !== void 0 && named.page !== page) this.byPage.delete(named.page);
		const known = this.byPage.get(page);
		if (known !== void 0 && known.name !== name) this.records.delete(known.name);
		const record = {
			page,
			name,
			lastUsedAt: now,
			...openerName === void 0 ? {} : { openerName },
			...known?.heldSince === void 0 ? {} : { heldSince: known.heldSince }
		};
		this.records.set(name, record);
		this.byPage.set(page, record);
		return record;
	}
	touch(name, now) {
		const record = this.get(name);
		if (record !== void 0) record.lastUsedAt = now;
	}
	enter(page) {
		this.busy.add(page);
	}
	leave(page) {
		this.busy.delete(page);
	}
	/** Park `name` for a human from `now`; returns the holds to drop so at most MAX_HELD_PAGES remain. */
	hold(name, now) {
		const record = this.get(name);
		if (record === void 0) return [];
		record.heldSince ??= now;
		record.lastUsedAt = now;
		return this.surplusHolds();
	}
	/** The agent navigated `name`: the page is back at work. */
	unhold(name) {
		const record = this.get(name);
		if (record !== void 0) record.heldSince = void 0;
	}
	/** Drop whatever name `page` was registered under. */
	forget(page) {
		const record = this.byPage.get(page);
		if (record === void 0) return;
		if (this.records.get(record.name) === record) this.records.delete(record.name);
		this.byPage.delete(page);
	}
	clear() {
		this.records.clear();
	}
	/** Names to recycle at `now`: idle working pages, expired holds, and holds beyond MAX_HELD_PAGES. */
	expired(now) {
		const expired = [];
		for (const record of this.records.values()) {
			if (this.pinned(record)) continue;
			const limit = record.heldSince === void 0 ? IDLE_PAGE_MS : HELD_PAGE_TTL_MS;
			if (now - (record.heldSince ?? record.lastUsedAt) >= limit) expired.push(record.name);
		}
		return [.../* @__PURE__ */ new Set([...expired, ...this.surplusHolds().map((record) => record.name)])];
	}
	/** Holds beyond MAX_HELD_PAGES, oldest first, leaving out any that cannot be closed right now. */
	surplusHolds() {
		const openHolds = this.heldCount;
		if (openHolds <= 3) return [];
		return [...this.records.values()].filter((record) => record.heldSince !== void 0 && !this.pinned(record)).sort((left, right) => (left.heldSince ?? 0) - (right.heldSince ?? 0)).slice(0, openHolds - 3);
	}
	/** A page cannot be recycled while it or anything it opened runs a command, or while an opener up its chain is parked. */
	pinned(record) {
		if (this.subtreeBusy(record)) return true;
		return record.heldSince === void 0 && this.underHold(record);
	}
	underHold(record) {
		const seen = /* @__PURE__ */ new Set();
		for (let current = record.openerName === void 0 ? void 0 : this.records.get(record.openerName); current !== void 0 && !seen.has(current); current = current.openerName === void 0 ? void 0 : this.records.get(current.openerName)) {
			seen.add(current);
			if (current.heldSince !== void 0) return true;
		}
		return false;
	}
	subtreeBusy(record) {
		if (this.busy.has(record.page)) return true;
		return [...this.records.values()].some((child) => child.openerName === record.name && this.subtreeBusy(child));
	}
};
// lib/types/host/browser-playwright/screenshots.js
/**
* Screenshots are evidence for humans, never model input: they are written to the harness
* cache instead of travelling inside tool results, and pruned by age so they do not pile up.
*/
const SCREENSHOT_MAX_AGE_MS = 6048e5;
const PNG_SIGNATURE = Buffer.from([
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
]);
const SHOT_FILE = /^shot-[0-9T]+-[0-9a-f]{6}\.png$/u;
/** Pixel size read from the PNG header: signature, then the IHDR length and type, then width and height. */
function pngDimensions(png) {
	if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("screenshot is not a PNG image");
	return {
		width: png.readUInt32BE(16),
		height: png.readUInt32BE(20)
	};
}
async function saveScreenshot(dir, png, now = Date.now()) {
	await mkdir(dir, { recursive: true });
	const stamp = new Date(now).toISOString().replace(/[-:.]/gu, "").slice(0, 15);
	const path = join(dir, `shot-${stamp}-${randomBytes(3).toString("hex")}.png`);
	await writeFile(path, png);
	return {
		path,
		...pngDimensions(png)
	};
}
/** Delete screenshot files older than `maxAgeMs`. Best effort: an unreadable directory or file is skipped. */
async function pruneScreenshots(dir, now = Date.now(), maxAgeMs = SCREENSHOT_MAX_AGE_MS) {
	const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
	const cutoff = now - maxAgeMs;
	await Promise.all(entries.filter((entry) => entry.isFile() && SHOT_FILE.test(entry.name)).map(async (entry) => {
		const path = join(dir, entry.name);
		const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: now }));
		if (mtimeMs < cutoff) await rm(path).catch(() => void 0);
	}));
}
// lib/types/host/browser-playwright/provider.js
/**
* Playwright persistent-Chromium implementation of the browser automation seam.
*/
const PLAYWRIGHT_BROWSER_PROVIDER_ID = "playwright";
const DEFAULT_SNAPSHOT_MAX_CHARS = 6e4;
const SWEEP_INTERVAL_MS = 6e4;
/** Read budget for a page that is still loading when its navigation timed out. */
const LOADING_READ_TIMEOUT_MS = 2e3;
function assertPositiveInteger(name, value) {
	if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`browser-playwright: ${name} must be a positive integer, got ${value}`);
}
function truncate(text, maxChars) {
	if (text.length <= maxChars) return {
		text,
		truncated: false
	};
	return {
		text: text.slice(0, maxChars),
		truncated: true
	};
}
function withTimeout(work, timeoutMs, fallback) {
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			resolve(fallback);
		}, timeoutMs);
		work.then((value) => {
			clearTimeout(timer);
			resolve(value);
		}, () => {
			clearTimeout(timer);
			resolve(fallback);
		});
	});
}
function isTimeoutError(error) {
	return error instanceof errors.TimeoutError;
}
/** Where screenshots go unless configured: disposable evidence, so they belong in the harness cache. */
function defaultScreenshotDir() {
	return dshCachePath("backlink-browser", "screenshots");
}
function parseSelector(raw) {
	let rest = raw;
	const frames = [];
	while (true) {
		const frame = /^frame\((.+)\)>>/u.exec(rest);
		if (frame === null) break;
		frames.push(frame[1]);
		rest = rest.slice(frame[0].length);
	}
	const prefixed = /^(role|label|placeholder|text|xy):(.*)$/su.exec(rest);
	if (prefixed === null) return {
		mode: "css",
		frames,
		value: rest
	};
	const kind = prefixed[1];
	const body = prefixed[2];
	if (kind === "xy") {
		const xy = /^(\d+),(\d+)$/u.exec(body);
		if (xy === null) throw new BrowserError(`browser xy selector must be xy:<x>,<y> with non-negative integers, got "${raw}"`, "BROWSER_ACTION_FAILED");
		return {
			mode: "xy",
			frames,
			x: Number(xy[1]),
			y: Number(xy[2])
		};
	}
	if (kind === "role") {
		const split = body.indexOf("|");
		if (split < 0) return {
			mode: "role",
			frames,
			value: body
		};
		const role = body.slice(0, split);
		const name = body.slice(split + 1);
		if (role.length === 0 || name.length === 0) throw new BrowserError(`browser role selector must be role:<role>|<name> with both non-empty, got "${raw}"`, "BROWSER_ACTION_FAILED");
		return {
			mode: "role",
			frames,
			value: role,
			name
		};
	}
	if (body.length === 0) throw new BrowserError(`browser ${kind} selector must be ${kind}:<text> with non-empty text`, "BROWSER_ACTION_FAILED");
	return {
		mode: kind,
		frames,
		value: body
	};
}
function buildLocator(page, addressing) {
	if (addressing.mode === "xy") return void 0;
	let root = page;
	for (const frame of addressing.frames) root = root.frameLocator(frame);
	switch (addressing.mode) {
		case "css": return root.locator(addressing.value);
		case "role": return root.getByRole(addressing.value, ...addressing.name === void 0 ? [] : [{ name: addressing.name }]);
		case "label": return root.getByLabel(addressing.value);
		case "placeholder": return root.getByPlaceholder(addressing.value);
		case "text": return root.getByText(addressing.value);
		default: return assertNever(addressing, "unhandled selector addressing");
	}
}
function elementLocator(page, addressing) {
	const locator = buildLocator(page, addressing);
	if (locator === void 0) throw new BrowserError("browser xy addressing supports click only", "BROWSER_ACTION_FAILED");
	return locator;
}
function throwIfAborted(signal, commandKind) {
	if (signal?.aborted) throw new BrowserError(`browser ${commandKind} aborted`, "BROWSER_ABORTED");
}
var PlaywrightSession = class {
	context;
	defaultTimeoutMs;
	defaultMaxChars;
	screenshotDir;
	now;
	closed = false;
	registry = new PageRegistry();
	chains = /* @__PURE__ */ new Map();
	watched = /* @__PURE__ */ new WeakSet();
	legacyTail = Promise.resolve();
	refSeq = 0;
	lastCommandAt;
	sweeping = false;
	sweepTimer;
	constructor(context, defaultTimeoutMs, defaultMaxChars, screenshotDir, now = Date.now) {
		this.context = context;
		this.defaultTimeoutMs = defaultTimeoutMs;
		this.defaultMaxChars = defaultMaxChars;
		this.screenshotDir = screenshotDir;
		this.now = now;
		this.lastCommandAt = now();
		this.sweepTimer = setInterval(() => {
			this.sweep().catch(() => void 0);
		}, SWEEP_INTERVAL_MS);
		this.sweepTimer.unref();
		this.context.on("close", () => {
			this.closed = true;
			clearInterval(this.sweepTimer);
		});
		this.context.on("page", (page) => {
			this.adoptPopup(page);
		});
		for (const existing of this.context.pages()) this.adopt(existing);
	}
	async act(command, signal) {
		throwIfAborted(signal, command.kind);
		if (this.closed) throw new BrowserError("browser session is closed", "BROWSER_SESSION_CLOSED");
		this.lastCommandAt = this.now();
		return await (command.page === void 0 ? this.chained(this.legacyTail, (tail) => {
			this.legacyTail = tail;
		}, command, signal) : this.chained(this.chains.get(command.page) ?? Promise.resolve(), (tail) => {
			this.chains.set(command.page, tail);
		}, command, signal));
	}
	/** Recycle pages nobody is using and shut the browser down once nothing needs it. Runs every minute; safe to call directly. */
	async sweep() {
		if (this.closed || this.sweeping) return;
		this.sweeping = true;
		try {
			const now = this.now();
			for (const name of this.registry.expired(now)) if (this.registry.expired(this.now()).includes(name)) await this.recycle(name);
			const idleSince = Math.max(this.lastCommandAt, this.registry.lastUsedAt);
			if (!this.closed && this.registry.heldCount === 0 && now - idleSince >= 18e5) await this.close();
		} finally {
			this.sweeping = false;
		}
	}
	async close() {
		if (this.closed) return;
		this.closed = true;
		clearInterval(this.sweepTimer);
		try {
			await this.context.close();
		} catch {}
		this.registry.clear();
	}
	chained(previous, store, command, signal) {
		const next = previous.then(() => this.execute(command, signal));
		store(next.catch(() => void 0));
		return next;
	}
	async execute(command, signal) {
		throwIfAborted(signal, command.kind);
		let target;
		const track = (found) => {
			this.registry.enter(found.page);
			target = found;
			return found;
		};
		try {
			switch (command.kind) {
				case "navigate": {
					const { page, ref } = track(await this.resolveForNavigate(command.page));
					const stillLoading = await this.goto(page, command);
					return await this.pageResult(page, ref, command.maxChars ?? this.defaultMaxChars, void 0, stillLoading);
				}
				case "snapshot": {
					const { page, ref } = track(await this.requirePage(command.page));
					const maxChars = command.maxChars ?? this.defaultMaxChars;
					if (command.format === "aria") {
						const { text, truncated } = truncate(await page.locator(command.selector ?? "body").ariaSnapshot(), maxChars);
						return {
							kind: "page",
							page: ref,
							url: page.url(),
							title: await page.title(),
							text,
							truncated
						};
					}
					if (command.format === "interactive") {
						const report = parseControlReport(await page.evaluate(VISIBLE_CONTROLS_SCRIPT));
						const title = await page.title();
						const { text, truncated } = truncate(renderPageControls(title, report), maxChars);
						return {
							kind: "page",
							page: ref,
							url: page.url(),
							title,
							text,
							truncated: truncated || report.truncated
						};
					}
					return await this.pageResult(page, ref, maxChars, command.selector);
				}
				case "click": {
					const { page } = track(await this.requirePage(command.page));
					const addressing = parseSelector(command.selector);
					if (addressing.mode === "xy") {
						await page.mouse.click(addressing.x, addressing.y);
						return { kind: "acked" };
					}
					await buildLocator(page, addressing)?.click({ timeout: this.defaultTimeoutMs });
					return { kind: "acked" };
				}
				case "fill": {
					const { page } = track(await this.requirePage(command.page));
					await elementLocator(page, parseSelector(command.selector)).fill(command.value, { timeout: this.defaultTimeoutMs });
					return { kind: "acked" };
				}
				case "select": {
					const { page } = track(await this.requirePage(command.page));
					await elementLocator(page, parseSelector(command.selector)).selectOption(command.value, { timeout: this.defaultTimeoutMs });
					return { kind: "acked" };
				}
				case "press": {
					const { page } = track(await this.requirePage(command.page));
					await page.keyboard.press(command.key);
					return { kind: "acked" };
				}
				case "upload": {
					const { page } = track(await this.requirePage(command.page));
					await elementLocator(page, parseSelector(command.selector)).setInputFiles([...command.files], { timeout: this.defaultTimeoutMs });
					return { kind: "acked" };
				}
				case "screenshot": {
					const { page } = track(await this.requirePage(command.page));
					const png = await page.screenshot({
						type: "png",
						timeout: this.defaultTimeoutMs
					});
					return {
						kind: "screenshot",
						...await saveScreenshot(this.screenshotDir, png, this.now())
					};
				}
				case "waitFor": {
					if (command.selector === void 0 && command.url === void 0) throw new BrowserError("waitFor requires a selector or a url", "BROWSER_ACTION_FAILED");
					const { page } = track(await this.requirePage(command.page));
					const timeout = command.timeoutMs ?? this.defaultTimeoutMs;
					if (command.selector !== void 0) await elementLocator(page, parseSelector(command.selector)).waitFor({
						state: "visible",
						timeout
					});
					else await page.waitForURL(command.url, { timeout });
					return { kind: "acked" };
				}
				case "bringToFront": {
					const { page, ref } = track(await this.requirePage(command.page));
					await page.bringToFront();
					const evicted = this.registry.hold(ref, this.now());
					const closed = evicted.map((record) => `"${record.name}" (${record.page.url()})`);
					for (const record of evicted) await this.recycle(record.name);
					return closed.length === 0 ? { kind: "acked" } : {
						kind: "acked",
						notice: `at most 3 pages stay parked; closed ${closed.join(", ")}`
					};
				}
				case "closePage": {
					const { ref } = track(await this.requirePage(command.page));
					await this.recycle(ref);
					return { kind: "acked" };
				}
				default: return assertNever(command, "unhandled browser command kind");
			}
		} catch (error) {
			if (error instanceof BrowserError) throw error;
			const detail = error instanceof Error ? error.message : String(error);
			if (this.closed) throw new BrowserError(`browser session closed during ${command.kind}: ${detail}`, "BROWSER_SESSION_CLOSED", { cause: error });
			if (target !== void 0 && target.page.isClosed()) throw new BrowserError(`browser page "${target.ref}" was closed during ${command.kind}; navigate again to reopen it`, "BROWSER_ACTION_FAILED", { cause: error });
			throw new BrowserError(`playwright ${command.kind} failed: ${detail}`, "BROWSER_ACTION_FAILED", { cause: error });
		} finally {
			if (target !== void 0) this.registry.leave(target.page);
		}
	}
	/** Navigate; reports `true` when the document arrived but did not reach its load state before the timeout. */
	async goto(page, command) {
		let committed = false;
		const onNavigated = (frame) => {
			if (frame === page.mainFrame()) committed = true;
		};
		page.on("framenavigated", onNavigated);
		try {
			await page.goto(command.url, {
				timeout: this.defaultTimeoutMs,
				waitUntil: command.waitUntil ?? "domcontentloaded"
			});
			return false;
		} catch (error) {
			if (!committed || !isTimeoutError(error) || page.isClosed()) throw error;
			return true;
		} finally {
			page.off("framenavigated", onNavigated);
		}
	}
	adopt(page, name, openerName) {
		const known = this.registry.recordFor(page);
		if (known !== void 0 && (name === void 0 || known.name === name)) return known.name;
		if (known !== void 0) this.chains.delete(known.name);
		const ref = name ?? `p${++this.refSeq}`;
		this.registry.bind(ref, page, this.now(), openerName ?? known?.openerName);
		this.watch(page);
		return ref;
	}
	/** Popups (OAuth windows, target=_blank links, ads) join the registry as they open, parented to their opener. */
	async adoptPopup(page) {
		const opener = await page.opener().catch(() => null);
		if (page.isClosed() || this.closed) return;
		const openerName = opener === null ? void 0 : this.registry.recordFor(opener)?.name;
		this.adopt(page, void 0, openerName);
	}
	watch(page) {
		if (this.watched.has(page)) return;
		this.watched.add(page);
		page.on("close", () => {
			const name = this.registry.recordFor(page)?.name;
			this.registry.forget(page);
			if (name !== void 0) this.chains.delete(name);
		});
		page.on("framenavigated", (frame) => {
			const name = this.registry.recordFor(page)?.name;
			if (frame === page.mainFrame() && name !== void 0) this.registry.touch(name, this.now());
		});
	}
	/** Mark `ref` as just used, for the idle sweep. */
	use(ref) {
		this.registry.touch(ref, this.now());
		return ref;
	}
	async requirePage(ref, skipHeld = false) {
		if (ref === void 0) {
			const open = this.context.pages().filter((page) => !page.isClosed());
			const candidates = skipHeld ? open.filter((page) => this.registry.recordFor(page)?.heldSince === void 0) : open;
			const last = candidates[candidates.length - 1];
			if (last) {
				const known = this.registry.recordFor(last);
				const found = known === void 0 ? this.adopt(last) : known.name;
				return {
					page: last,
					ref: this.use(found)
				};
			}
			const page = await this.context.newPage();
			return {
				page,
				ref: this.use(this.adopt(page))
			};
		}
		const record = this.registry.get(ref);
		if (record === void 0) throw new BrowserError(`browser page "${ref}" is not open`, "BROWSER_ACTION_FAILED");
		return {
			page: record.page,
			ref: this.use(ref)
		};
	}
	async resolveForNavigate(ref) {
		if (ref !== void 0) {
			const existing = this.registry.get(ref);
			if (existing !== void 0) {
				this.registry.unhold(ref);
				return {
					page: existing.page,
					ref: this.use(ref)
				};
			}
			const page = await this.context.newPage();
			return {
				page,
				ref: this.use(this.adopt(page, ref))
			};
		}
		return await this.requirePage(void 0, true);
	}
	/** Close a page and every popup it opened (popups first), then forget them. */
	async recycle(name) {
		const record = this.registry.get(name);
		if (record === void 0) return;
		const popups = this.registry.names().filter((other) => this.registry.get(other)?.openerName === name);
		for (const popup of popups) await this.recycle(popup);
		await record.page.close({ runBeforeUnload: false }).catch(() => void 0);
		this.registry.forget(record.page);
	}
	async pageResult(page, ref, maxChars, selector, stillLoading = false) {
		const url = page.url();
		const body = page.locator(selector ?? "body");
		let title;
		let rawText;
		if (stillLoading) {
			title = await withTimeout(page.title(), LOADING_READ_TIMEOUT_MS, "");
			rawText = await body.innerText({ timeout: LOADING_READ_TIMEOUT_MS }).catch(() => "");
		} else [title, rawText] = await Promise.all([page.title(), body.innerText()]);
		const { text, truncated } = truncate(rawText, maxChars);
		return {
			kind: "page",
			page: ref,
			url,
			title,
			text,
			truncated,
			...stillLoading ? { stillLoading: true } : {}
		};
	}
};
var PlaywrightBrowserProvider = class {
	config;
	id = PLAYWRIGHT_BROWSER_PROVIDER_ID;
	constructor(config) {
		this.config = config;
	}
	available() {
		return true;
	}
	async open(signal) {
		throwIfAborted(signal, "launch");
		assertPositiveInteger("defaultTimeoutMs", this.config.defaultTimeoutMs);
		const screenshotDir = this.config.screenshotDir ?? defaultScreenshotDir();
		await pruneScreenshots(screenshotDir).catch(() => void 0);
		let context;
		try {
			context = await chromium.launchPersistentContext(this.config.userDataDir, {
				headless: this.config.headless,
				timeout: this.config.defaultTimeoutMs,
				...this.config.channel.length > 0 ? { channel: this.config.channel } : {},
				...this.config.ignoreDefaultArgs.length > 0 ? { ignoreDefaultArgs: [...this.config.ignoreDefaultArgs] } : {},
				args: [...this.config.windowPosition === void 0 ? [] : [`--window-position=${this.config.windowPosition}`], ...this.config.launchArgs]
			});
		} catch (error) {
			throw new BrowserError(`failed to launch the persistent browser profile at ${this.config.userDataDir}: ${String(error instanceof Error ? error.message : error)}`, "BROWSER_LAUNCH_FAILED", { cause: error });
		}
		return new PlaywrightSession(context, this.config.defaultTimeoutMs, DEFAULT_SNAPSHOT_MAX_CHARS, screenshotDir);
	}
};
// lib/types/host/browser-playwright/index.js
/**
* Service Provider for the Playwright persistent-Chromium browser seam.
*/
const name = "browser-playwright";
const inject = ["browser"];
const Config = z.object({
	userDataDir: z.string(),
	screenshotDir: z.string(),
	headless: z.boolean().default(false),
	channel: z.string().default("chrome"),
	defaultTimeoutMs: z.number().default(15e3),
	launchArgs: z.array(z.string()).default([]),
	ignoreDefaultArgs: z.array(z.string()).default([]),
	windowPosition: z.string()
});
function apply(ctx, config) {
	const userDataDir = (config.userDataDir ?? process.env.DSH_BACKLINK_BROWSER_PROFILE ?? dshHomePath("backlink-browser-profile")).trim();
	if (userDataDir.length === 0) throw new Error("browser-playwright: userDataDir must not be empty");
	const screenshotDir = (config.screenshotDir ?? process.env.DSH_BACKLINK_SCREENSHOT_DIR ?? defaultScreenshotDir()).trim();
	if (screenshotDir.length === 0) throw new Error("browser-playwright: screenshotDir must not be empty");
	const defaultTimeoutMs = config.defaultTimeoutMs ?? 15e3;
	if (!Number.isSafeInteger(defaultTimeoutMs) || defaultTimeoutMs <= 0) throw new Error(`browser-playwright: defaultTimeoutMs must be a positive integer, got ${defaultTimeoutMs}`);
	const resolved = {
		userDataDir,
		screenshotDir,
		headless: config.headless ?? false,
		channel: config.channel ?? "chrome",
		defaultTimeoutMs,
		launchArgs: config.launchArgs ?? [],
		ignoreDefaultArgs: config.ignoreDefaultArgs ?? [],
		windowPosition: config.windowPosition
	};
	ctx.effect(() => ctx.browser.registerProvider(new PlaywrightBrowserProvider(resolved)), "browser-playwright: provider");
}
export { Config, PLAYWRIGHT_BROWSER_PROVIDER_ID, PlaywrightBrowserProvider, apply, defaultScreenshotDir, inject, name };
