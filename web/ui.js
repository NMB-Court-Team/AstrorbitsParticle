/*
 * ui.js — 界面、控件与 Canvas 预览
 *
 * 数据流：state.def（与 effects/*.json 同构）→ Fx.bind → Fx.Playback → 每帧采样 → Canvas 2D。
 * 任何控件改动只写 state.def，然后 commit()；下一帧开头重新绑定。
 */
(function () {
	'use strict';

	const Core = window.APCore;
	const St = window.APStyles;
	const Fx = window.APEffect;
	const Presets = window.APPresets;
	const DEG = Math.PI / 180;
	const SVG_NS = 'http://www.w3.org/2000/svg';

	// ───────────────────────── DOM 小工具 ─────────────────────────
	const $ = (sel) => document.querySelector(sel);

	function h(tag, props, ...kids) {
		const node = document.createElement(tag);
		if (props) {
			for (const key of Object.keys(props)) {
				const value = props[key];
				if (value === null || value === undefined || value === false) continue;
				if (key === 'class') node.className = value;
				else if (key === 'text') node.textContent = value;
				else if (key === 'html') node.innerHTML = value;
				else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
				else node.setAttribute(key, value === true ? '' : value);
			}
		}
		for (const kid of kids.flat(4)) {
			if (kid === null || kid === undefined || kid === false) continue;
			node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
		}
		return node;
	}

	function icon(id, cls) {
		const svg = document.createElementNS(SVG_NS, 'svg');
		svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
		const use = document.createElementNS(SVG_NS, 'use');
		use.setAttribute('href', '#' + id);
		svg.append(use);
		return svg;
	}

	const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
	const fmtNum = (v, digits) => {
		if (!Number.isFinite(v)) return '0';
		const s = Number(v).toFixed(digits === undefined ? 3 : digits);
		return s.replace(/\.?0+$/, '') || '0';
	};

	// 最近的控制台输出，随反馈一起导出
	const consoleLog = [];
	function noteConsole(level, text) {
		consoleLog.push(`${new Date().toISOString().slice(11, 19)} ${level} ${text}`);
		if (consoleLog.length > 40) consoleLog.shift();
		if (typeof window.__AP_ERRORS !== 'undefined' && level === 'error') window.__AP_ERRORS.push(text);
	}
	for (const level of ['error', 'warn']) {
		const original = console[level].bind(console);
		console[level] = (...args) => {
			noteConsole(level, args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
			original(...args);
		};
	}
	window.addEventListener('unhandledrejection', (event) => {
		noteConsole('error', 'unhandled rejection: ' + (event.reason && event.reason.message ? event.reason.message : event.reason));
	});

	let toastTimer = 0;
	function toast(text, bad) {
		const box = $('#toast');
		box.textContent = text;
		box.className = 'toast' + (bad ? ' bad' : '');
		box.hidden = false;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => { box.hidden = true; }, 2200);
	}

	// ───────────────────────── 状态 ─────────────────────────
	const state = {
		def: null,
		bound: null,
		problems: [],
		playback: null,
		seed: '12345',
		age: 0,
		playing: true,
		speed: 1,
		previewLoop: true,
		dirty: true,
		effectName: 'my_effect',
		outputTab: 'json',
		library: [],
		libraryActive: null,
		effectNote: '',
		docs: [],
		activeDoc: 0,
		docSeq: 1,
		rootDef: null,
		defPath: [],
		camera: { yaw: 34, pitch: 15, dist: 22, target: [0, 2.6, 0] },
		cameraView: { yaw: 34, pitch: 15, dist: 22, target: [0, 2.6, 0] },
		showGrid: true,
		useGround: false,
		spriteMode: 'texture',
		trueColor: false,
		open: { base: true, emission: true, physics: false, appearance: true, trail: false, splash: false, visibility: false, params: true },
		fps: 0,
		splashAcc: 0,
		lastFrame: 0,
	};

	const styleOf = (def) => St.styleById(def.style) || St.STYLES[0];

	function normalizeDef(def) {
		// 编辑器里显示真实数值而不是「缺省」：绑定语义不变，只是把默认值写实。
		const a = def.appearance;
		if (a.size === null) a.size = 0.2;
		if (a.sizeByAge === null) a.sizeByAge = [[0, 1], [1, 0]];
		if (a.alphaByAge === null) a.alphaByAge = [[0, 1], [0.7, 1], [1, 0]];
		if (a.stretch === null) a.stretch = 0;
		if (a.spin === null) a.spin = 0;
		if (a.color === null) a.color = '#FFFFFF';
		return def;
	}

	// ───────────────────────── 标签页 / 多文档 ─────────────────────────
	function currentDoc() {
		return state.docs[state.activeDoc] || null;
	}

	function loadDoc(doc) {
		state.rootDef = doc.def;
		state.defPath = [];
		state.def = doc.def;
		state.effectName = doc.id;
		state.effectNote = doc.note || '';
		state.libraryActive = doc.libraryId || null;
		$('#effectName').value = doc.id;
		state.age = 0;
		state.playing = true;
		state.dirty = true;
		syncJsonEditor();
		rebuildInspector();
		updateChrome();
		ensureBound();
		frameEffect();
		renderTabs();
		renderLibrary();
	}

	function openDocument(def, id, libraryId, note) {
		const doc = { key: state.docSeq++, def, id, libraryId: libraryId || null, note: note || '', dirty: false };
		state.docs.push(doc);
		state.activeDoc = state.docs.length - 1;
		loadDoc(doc);
		return doc;
	}

	function activateDoc(index) {
		if (index === state.activeDoc || !state.docs[index]) return;
		state.activeDoc = index;
		loadDoc(state.docs[index]);
	}

	function closeDoc(index) {
		if (state.docs.length <= 1) {
			toast('至少保留一个标签页');
			return;
		}
		const closed = state.docs[index];
		const draftChanged = hasJsonChanges(closed);
		if (draftChanged && !window.confirm(`关闭「${closed.id}」并丢弃 JSON 草稿？`)) return;
		state.docs.splice(index, 1);
		if (state.activeDoc !== index) {
			if (state.activeDoc > index) state.activeDoc--;
			renderTabs();
		} else {
			state.activeDoc = Math.min(index, state.docs.length - 1);
			loadDoc(state.docs[state.activeDoc]);
		}
		toast(closed.dirty || draftChanged ? `已关闭「${closed.id}」，未保存的改动已丢弃` : `已关闭「${closed.id}」`);
	}

	/** 改动后只更新当前标签的文字与未保存标记，不重建整个条。 */
	function syncActiveTab() {
		const doc = currentDoc();
		const node = document.querySelector('.tab.on');
		if (!doc || !node) return;
		const label = node.querySelector('.label');
		if (label && label.textContent !== doc.id) label.textContent = doc.id;
		const dot = node.querySelector('.dot');
		if (dot) dot.hidden = !doc.dirty && !hasJsonChanges(doc);
	}

	function renderTabs() {
		const bar = $('#tabBar');
		bar.innerHTML = '';
		state.docs.forEach((doc, index) => {
			const style = St.styleById(doc.def.style) || St.STYLES[0];
			const tab = h('button', {
				class: 'tab' + (index === state.activeDoc ? ' on' : ''),
				title: `${doc.id}${doc.note ? ' · ' + doc.note : ''} · ${style.title}`,
				onclick: () => activateDoc(index),
			},
				icon('s-' + style.icon),
				h('span', { class: 'label' }, doc.id),
				h('span', { class: 'dot', hidden: !doc.dirty && !hasJsonChanges(doc) }),
				h('span', {
					class: 'close',
					title: '关闭标签页',
					onclick: (event) => { event.stopPropagation(); closeDoc(index); },
				}, '×'));
			bar.append(tab);
		});
		bar.append(h('button', { class: 'tab-new', title: '新建效果（Ctrl+Alt+N）', onclick: newEffect }, '+'));
	}

	// ───────────────────────── 效果库（localStorage） ─────────────────────────
	const LIBRARY_KEY = 'ap.studio.library.v1';

	function loadLibrary() {
		try {
			const raw = localStorage.getItem(LIBRARY_KEY);
			const parsed = raw ? JSON.parse(raw) : [];
			state.library = Array.isArray(parsed)
				? parsed.filter((entry) => entry && typeof entry.id === 'string' && typeof entry.json === 'string')
				: [];
		} catch (err) {
			state.library = [];
		}
	}

	function persistLibrary() {
		try {
			localStorage.setItem(LIBRARY_KEY, JSON.stringify(state.library));
			return true;
		} catch (err) {
			toast('效果库写入失败，改动仅保留在当前页面。可导出库备份。', true);
			return false;
		}
	}

	function libraryEntry(id) {
		return state.library.find((entry) => entry.id === id) || null;
	}

	function referenceId(id) {
		return id.includes(':') ? id : 'astrorbitsparticle:' + id;
	}

	function libraryTarget(id) {
		if (!id) return null;
		const ref = referenceId(id);
		return libraryEntry(id) || state.library.find((entry) => referenceId(entry.id) === ref) || null;
	}

	function renderLibrary() {
		const list = $('#libraryList');
		$('#libraryCount').textContent = state.library.length ? `${state.library.length} 个` : '空';
		list.innerHTML = '';
		if (!state.library.length) {
			list.append(h('div', { class: 'library-empty' }, '库是空的。改好参数后点「保存」按 id 存进来。'));
			return;
		}
		for (const entry of state.library) {
			const style = St.styleById(entry.style) || null;
			const row = h('div', {
				class: 'library-row' + (entry.id === state.libraryActive ? ' on' : ''),
				title: `${entry.id}${entry.note ? ' · ' + entry.note : ''} · ${style ? style.title : entry.style}`,
				onclick: () => openLibraryEffect(entry.id),
			}, icon(style ? 's-' + style.icon : 'i-branch'), h('b', {}, entry.id),
			h('small', {}, entry.note || (style ? style.title : '')));
			row.append(h('button', {
				class: 'del',
				title: '从库中删除',
				onclick: (event) => { event.stopPropagation(); deleteLibraryEntry(entry.id); },
			}, '×'));
			list.append(row);
		}
	}

	/** 按样式生成一份空白定义：模型默认的发射/物理/外观，参数取该样式的默认值。 */
	function buildBlankEffect(styleId) {
		const style = St.styleById(styleId) || St.STYLES[0];
		return normalizeDef(Fx.parseDefinition({
			style: style.id,
			duration: 4,
			emission: { mode: 'burst', count: 200, lifetime: 4, lifetimeJitter: 0.1 },
			physics: { gravity: [0, -9.8, 0], drag: 0, wind: [0, 0, 0] },
			appearance: { sprite: 'minecraft:generic_0', size: 0.2, sizeJitter: 0.15, color: '#FFFFFF' },
			visibility: { requireScene: false, viewDistance: 128 },
			params: St.defaultParams(style),
		}));
	}

	function nextEffectId() {
		const taken = new Set(state.library.map((entry) => entry.id));
		for (const doc of state.docs) taken.add(doc.id);
		let index = 1;
		while (taken.has(`effect_${index}`)) index++;
		return `effect_${index}`;
	}

	/** 新建空白效果：沿用当前样式，id 取第一个没被占用的 effect_N。 */
	function newEffect() {
		const id = nextEffectId();
		const def = buildBlankEffect(state.def.style);
		openDocument(def, id, null);
		toast(`已新建「${id}」（${styleOf(def).title}），改完点「保存」`);
	}

	/** 存进效果库，并返回库条目。 */
	function storeEntry(id, def) {
		const entry = { id, note: '', style: def.style, json: JSON.stringify(Fx.definitionToJson(def), null, 2), updated: Date.now() };
		const existing = libraryEntry(id);
		if (existing) Object.assign(existing, entry);
		else state.library.unshift(entry);
		return entry;
	}

	/** 给当前效果新建一个同样式子效果并挂上，父子都存进库。 */
	function createSubEffect() {
		if (!canSaveCurrent()) return;
		const id = nextEffectId();
		const child = buildBlankEffect(state.def.style);
		storeEntry(id, child);
		state.def.subEffects.push({ trigger: 'impact', id: referenceId(id) });
		const saved = saveCurrentToLibrary();
		updateOutput();
		if (saved) toast(`已新建子效果「${id}」并挂上`);
	}

	/** 模板自带的附属定义：载入模板时放进效果库，子效果才有东西可编辑。 */
	function importCompanions(preset) {
		const also = preset.also || [];
		if (!also.length) return;
		let changed = false;
		for (const companion of also) {
			if (libraryEntry(companion.id)) continue;
			let style = null;
			try { style = Fx.parseDefinition(companion.json).style; } catch (err) { style = null; }
			state.library.unshift({
				id: companion.id,
				note: '模板自带',
				source: 'template',
				style,
				json: companion.json,
				updated: Date.now(),
			});
			changed = true;
		}
		if (!changed) return;
		persistLibrary();
		renderLibrary();
	}

	function canSaveCurrent() {
		if (!isValidId(state.effectName)) {
			toast('请先填写有效的配置 id', true);
			return false;
		}
		if (hasJsonChanges(currentDoc())) {
			enterJsonEdit();
			toast('请先应用或丢弃 JSON 草稿', true);
			return false;
		}
		return true;
	}

	/** 把当前定义按 id 存进效果库，同名覆盖。 */
	function saveCurrentToLibrary() {
		if (!canSaveCurrent()) return false;
		const id = state.effectName;
		const entry = { id, note: state.effectNote || '', style: activeRoot().style, json: definitionText(), updated: Date.now() };
		const existing = libraryEntry(id);
		if (existing) Object.assign(existing, entry);
		else state.library.unshift(entry);
		const saved = persistLibrary();
		state.libraryActive = id;
		$('#effectName').value = id;
		const doc = currentDoc();
		if (doc) {
			doc.id = id;
			doc.libraryId = id;
			doc.note = state.effectNote || '';
			doc.dirty = !saved;
		}
		renderLibrary();
		renderTabs();
		refreshSections();
		updateChrome();
		if (saved) toast(existing ? `已更新「${id}」` : `已保存「${id}」到效果库`);
		return saved;
	}

	function openLibraryEffect(id) {
		const entry = libraryEntry(id);
		if (!entry) return;
		const opened = state.docs.find((doc) => doc.libraryId === id);
		if (opened) {
			activateDoc(state.docs.indexOf(opened));
			return;
		}
		let parsed;
		try {
			parsed = normalizeDef(Fx.parseDefinition(entry.json));
		} catch (err) {
			toast('库里的定义解析失败：' + err.message, true);
			return;
		}
		openDocument(parsed, id, id, entry.note);
		toast(`已载入「${id}」`);
	}

	function deleteLibraryEntry(id) {
		state.library = state.library.filter((entry) => entry.id !== id);
		if (state.libraryActive === id) state.libraryActive = null;
		const saved = persistLibrary();
		renderLibrary();
		refreshSections();
		if (saved) toast(`已删除「${id}」`);
	}

	function exportLibrary() {
		if (!state.library.length) { toast('效果库是空的', true); return; }
		downloadFile('astrorbitsparticle-effects.json', JSON.stringify(state.library, null, 2), 'application/json');
	}

	function importLibraryFile(file) {
		const reader = new FileReader();
		reader.onload = () => {
			try {
				const parsed = JSON.parse(String(reader.result));
				if (!Array.isArray(parsed)) throw new Error('顶层不是数组');
				const imported = new Map();
				for (const entry of parsed) {
					if (!entry || typeof entry.id !== 'string' || !isValidId(entry.id) || typeof entry.json !== 'string') {
						throw new Error('条目缺少有效的 id 或 JSON 定义');
					}
					Fx.parseDefinition(entry.json);
					imported.set(entry.id, entry);
				}
				const library = new Map(state.library.map((entry) => [entry.id, entry]));
				for (const [id, entry] of imported) library.set(id, entry);
				state.library = [...library.values()];
				const saved = persistLibrary();
				renderLibrary();
				refreshSections();
				if (saved) toast(`已导入 ${imported.size} 个效果`);
			} catch (err) {
				toast('导入失败：' + err.message, true);
			}
		};
		reader.onerror = () => toast('读取效果库文件失败', true);
		reader.readAsText(file);
	}

	function applyPreset(preset, quiet) {
		const def = normalizeDef(Fx.parseDefinition(preset.json));
		importCompanions(preset);
		if (quiet) {
			// 首屏由 URL 参数指定预设：直接替换第一个标签的内容
			state.rootDef = def;
			state.defPath = [];
			state.def = def;
			const doc = currentDoc();
			if (doc) { doc.def = def; doc.dirty = false; }
			state.age = 0;
			state.playing = true;
			state.dirty = true;
			state.libraryActive = null;
			rebuildInspector();
			updateChrome();
			ensureBound();
			frameEffect();
			renderTabs();
			return;
		}
		openDocument(def, nextEffectId(), null);
		notify(`已载入模板：${preset.name}`);
	}

	/**
	 * 按「画面里大多数粒子」的半径取景：包围球取的是全年龄最大值，
	 * 直接拿它当取景半径会让彗星这类飞得很远的样式缩成一个点。
	 */
	function fitRadius() {
		const playback = state.playback;
		if (!playback || !state.bound) return 8;
		const distances = [];
		for (const fraction of [0.2, 0.45]) {
			const buffer = playback.sample(state.def.duration * fraction, false);
			const stride = Math.max(1, Math.floor(buffer.count / 300));
			for (let i = 0; i < buffer.count; i += stride) {
				distances.push(Math.hypot(buffer.x[i], buffer.y[i], buffer.z[i]));
			}
		}
		if (!distances.length) return 8;
		distances.sort((a, b) => a - b);
		return distances[Math.floor(distances.length * 0.62)] || 8;
	}

	/** 地面取在「粒子最低处附近」，保证水平面真的能被下落粒子穿过。 */
	/** 定义是否需要地面才能看到落点。 */
	function wantsGround(def) {
		if (def.splash) return true;
		return (def.subEffects || []).some((entry) => entry.trigger === 'impact' || entry.trigger === 'particle_end');
	}

	/** 开关地面平面，并同步播放器的溅射检测面。 */
	function enableGround(on) {
		state.useGround = on;
		const box = $('#chkGround');
		if (box) box.checked = on;
		state.groundY = on ? autoGroundY() : null;
		if (state.playback) {
			state.playback.groundY = state.groundY;
			state.playback.resetSplash();
		}
	}

	function autoGroundY() {
		const playback = state.playback;
		if (!playback) return -6;
		const params = state.bound.styleParams;
		if (state.def.style === 'astrorbitsparticle:rain' && params.heightOffset > 0 && !params.wrap) return 0;
		const ys = [];
		for (const fraction of [0.3, 0.6, 0.9]) {
			const buffer = playback.sample(state.def.duration * fraction, false);
			const stride = Math.max(1, Math.floor(buffer.count / 250));
			for (let i = 0; i < buffer.count; i += stride) ys.push(buffer.y[i]);
		}
		if (!ys.length) return -6;
		ys.sort((a, b) => a - b);
		return Math.round(ys[Math.floor(ys.length * 0.08)] * 10) / 10;
	}

	/** 按画面里大多数粒子的范围把相机拉到合适距离。 */
	function frameEffect() {
		const radius = Math.max(2, fitRadius());
		state.camera.dist = clamp(radius * 1.35 + 3, 7, 40);
		state.camera.target = [0, clamp(radius * 0.26, 0, 4.5), 0];
	}

	const liveRefreshers = new Set();
	// 曲线编辑器在窗口尺寸变化时需要按新宽度重画；统一登记，重建时清空
	const curveRenderers = new Set();

	function commit(options) {
		state.dirty = true;
		const doc = currentDoc();
		if (doc) {
			doc.dirty = true;
			syncActiveTab();
		}
		for (const refresh of liveRefreshers) refresh();
		if (options && options.structure) rebuildInspector();
	}

	// ───────────────────────── 预览渲染 ─────────────────────────
	const canvas = $('#view');
	const ctx = canvas.getContext('2d');
	const view = { w: 800, h: 500, dpr: 1, focal: 600, fov: 62 * DEG };

	// ── 贴图 ──
	// assets/particles/manifest.js 声明 sprite id → 图片文件；没有图片时回落到程序化形状。
	const SHAPE = 64;
	const SPRITE_ENTRIES = new Map();
	const imageCache = new Map();
	const tintCache = new Map();
	const shapeCache = new Map();
	let nextTextureId = 1;

	function loadSpriteManifest() {
		const data = window.AP_SPRITES;
		if (!data || !Array.isArray(data.entries)) return;
		for (const entry of data.entries) {
			if (!entry || !entry.id) continue;
			const files = Array.isArray(entry.files) ? entry.files.slice() : [];
			for (const file of files) {
				if (!imageCache.has(file)) {
					imageCache.set(file, { img: null, ready: false, failed: false, id: nextTextureId++ });
				}
			}
			SPRITE_ENTRIES.set(entry.id, { files, source: entry.source || '' });
		}
	}

	function imageFor(file) {
		let record = imageCache.get(file);
		if (!record) {
			record = { img: null, ready: false, failed: false, id: nextTextureId++ };
			imageCache.set(file, record);
		}
		if (!record.img && !record.failed) {
			const img = new Image();
			img.onload = () => {
				record.ready = true;
				const waiters = record.waiters || [];
				record.waiters = [];
				for (const callback of waiters) callback();
			};
			img.onerror = () => { record.failed = true; };
			img.src = 'assets/particles/' + file;
			record.img = img;
		}
		return record;
	}

	function baseShape(shape) {
		let canvas = shapeCache.get(shape);
		if (!canvas) {
			canvas = window.APShapes.makeSprite(shape);
			shapeCache.set(shape, canvas);
		}
		return canvas;
	}

	/** 按 (贴图, 量化颜色) 缓存上色结果；没有图片时用程序化形状顶替。 */
	function textureFor(file, shape, argb) {
		const record = file ? imageFor(file) : null;
		let textureId;
		let source;
		if (record && record.ready && !record.failed) {
			textureId = record.id;
			source = record.img;
		} else {
			textureId = 10000 + window.APShapes.SHAPES.indexOf(shape);
			source = baseShape(shape);
		}
		// 白色 = 不上色，直接画贴图本身（与原版 color*texture 在 color=白 时一致）
		if ((argb & 0xffffff) === 0xffffff) return source;

		const r = ((argb >>> 16) & 0xff) >> 3;
		const g = ((argb >>> 8) & 0xff) >> 3;
		const b = (argb & 0xff) >> 3;
		const key = ((textureId * 32 + r) * 32 + g) * 32 + b;
		let canvas = tintCache.get(key);
		if (canvas) return canvas;

		// 按贴图原始分辨率上色：原版粒子贴图常见 8×8，放大会糊成一团灰雾
		const width = source.width || SHAPE;
		const height = source.height || SHAPE;
		canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const g2 = canvas.getContext('2d');
		// 原版是 color * texture：先铺色，再用 multiply 叠贴图保留自身明暗，最后用贴图恢复 alpha
		g2.fillStyle = `rgb(${(r << 3) | (r >> 2)},${(g << 3) | (g >> 2)},${(b << 3) | (b >> 2)})`;
		g2.fillRect(0, 0, width, height);
		g2.globalCompositeOperation = 'multiply';
		g2.drawImage(source, 0, 0);
		g2.globalCompositeOperation = 'destination-in';
		g2.drawImage(source, 0, 0);

		if (tintCache.size > 900) tintCache.clear();
		tintCache.set(key, canvas);
		return canvas;
	}

	/**
	 * 一帧内如何选图：单图直接定，effect 用 seed，cycle 用年龄，
	 * particle 逐粒子用 SPRITE 流（与原版 SpriteSet 的三种变体对应）。
	 */
	function buildSpritePlan(appearance, age) {
		const shape = window.APShapes.shapeFor(appearance.sprite);
		if (state.spriteMode === 'approx') return { fixed: null, files: null, shape };
		const entry = SPRITE_ENTRIES.get(appearance.sprite);
		if (!entry || entry.files.length === 0) return { fixed: null, files: null, shape };
		const files = entry.files;
		if (files.length === 1) return { fixed: files[0], files: null, shape };
		if (appearance.spriteVariation === 'effect') {
			let seedValue;
			try { seedValue = BigInt(String(state.seed).trim()); } catch (err) { seedValue = 0n; }
			const index = Number((seedValue >> 1n) % BigInt(files.length));
			return { fixed: files[Math.abs(index)], files: null, shape };
		}
		if (appearance.spriteVariation === 'cycle') {
			const frame = Math.floor(age * 20 / Math.max(1, appearance.spriteCycleTicks)) % files.length;
			return { fixed: files[(frame + files.length) % files.length], files: null, shape };
		}
		return { fixed: null, files, shape };
	}

	function particleVariantFile(files, index) {
		const rand = state.playback ? state.playback.rand : null;
		const bits = rand ? rand.hashLo(Core.Streams.SPRITE, index, 0) : index;
		return files[(bits >>> 1) % files.length];
	}

	/** 轨道相机的平滑量：state.camera 是目标值，cameraBasis 用跟随后的一帧值。 */
	function updateCamera(dt) {
		const to = state.camera;
		const current = state.cameraView;
		const k = 1 - Math.exp(-dt * 14);
		current.yaw += (to.yaw - current.yaw) * k;
		current.pitch += (to.pitch - current.pitch) * k;
		current.dist += (to.dist - current.dist) * k;
		for (let i = 0; i < 3; i++) current.target[i] += (to.target[i] - current.target[i]) * k;
	}

	/** 由任意相机状态算出基向量；投影用平滑后的 cameraView，取景用目标值。 */
	function cameraBasisFor(cam) {
		const yaw = cam.yaw * DEG;
		const pitch = cam.pitch * DEG;
		const cp = Math.cos(pitch);
		const pos = [
			cam.target[0] + cam.dist * cp * Math.sin(yaw),
			cam.target[1] + cam.dist * Math.sin(pitch),
			cam.target[2] + cam.dist * cp * Math.cos(yaw),
		];
		const fwd = Core.vnorm(cam.target[0] - pos[0], cam.target[1] - pos[1], cam.target[2] - pos[2]);
		// right = fwd × 世界上方，屏幕 +x；写成 [fwd.z, 0, -fwd.x] 会让整幅画面左右镜像
		let right = [-fwd[2], 0, fwd[0]];
		if (Core.vlen(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0];
		else right = Core.vnorm(right[0], right[1], right[2]);
		const up = [
			right[1] * fwd[2] - right[2] * fwd[1],
			right[2] * fwd[0] - right[0] * fwd[2],
			right[0] * fwd[1] - right[1] * fwd[0],
		];
		return { pos, fwd, right, up };
	}

	function cameraBasis() {
		return cameraBasisFor(state.cameraView);
	}

	// 投影结果写进复用数组，避免逐粒子分配
	const proj = new Float32Array(4);

	function project(cam, x, y, z) {
		const dx = x - cam.pos[0];
		const dy = y - cam.pos[1];
		const dz = z - cam.pos[2];
		const depth = dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
		if (depth <= NEAR) return null;
		const sx = (dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2]);
		const sy = (dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2]);
		const s = view.focal / depth;
		proj[0] = view.w / 2 + sx * s;
		proj[1] = view.h / 2 - sy * s;
		proj[2] = depth;
		proj[3] = s;
		return proj;
	}

	const NEAR = 0.1;

	function depthOf(cam, x, y, z) {
		return (x - cam.pos[0]) * cam.fwd[0] + (y - cam.pos[1]) * cam.fwd[1] + (z - cam.pos[2]) * cam.fwd[2];
	}

	/**
	 * 把线段裁到近平面再投影。端点落到相机背后时裁掉那一段，
	 * 而不是整条丢掉（近距离网格消失）或贴着近平面投影出天量坐标（轴被拉长）。
	 */
	function clipSegmentNear(cam, a, b) {
		const da = depthOf(cam, a[0], a[1], a[2]);
		const db = depthOf(cam, b[0], b[1], b[2]);
		if (da < NEAR && db < NEAR) return null;
		if (da >= NEAR && db >= NEAR) return [a, b];
		const clipDepth = NEAR * 1.01;
		const t = (clipDepth - da) / (db - da);
		const mid = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
		return da < NEAR ? [mid, b] : [a, mid];
	}

	function drawWorldLine(cam, a, b, style, width) {
		const clipped = clipSegmentNear(cam, a, b);
		if (!clipped) return;
		const pa = project(cam, clipped[0][0], clipped[0][1], clipped[0][2]);
		if (!pa) return;
		const ax = proj[0], ay = proj[1];
		const pb = project(cam, clipped[1][0], clipped[1][1], clipped[1][2]);
		if (!pb) return;
		ctx.strokeStyle = style;
		ctx.lineWidth = width || 1;
		ctx.beginPath();
		ctx.moveTo(ax, ay);
		ctx.lineTo(proj[0], proj[1]);
		ctx.stroke();
	}

	/** 单一平面的 Sutherland–Hodgman 裁剪，供地面四边形使用。 */
	function clipPolygonNear(cam, points) {
		const out = [];
		for (let i = 0; i < points.length; i++) {
			const a = points[i];
			const b = points[(i + 1) % points.length];
			const da = depthOf(cam, a[0], a[1], a[2]);
			const db = depthOf(cam, b[0], b[1], b[2]);
			if (da >= NEAR) out.push(a);
			if ((da >= NEAR) !== (db >= NEAR)) {
				const t = (NEAR * 1.01 - da) / (db - da);
				out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
			}
		}
		return out;
	}

	// ── 视图交互用到的取景函数（模块作用域，调试与测试直接调用） ──
	const canvasRect = () => canvas.getBoundingClientRect();

	function cameraPan(dx, dy) {
		const cam = cameraBasis();
		const worldPerPixel = 2 * state.cameraView.dist * Math.tan(view.fov / 2) / view.h;
		const target = state.camera.target;
		target[0] += (-cam.right[0] * dx + cam.up[0] * dy) * worldPerPixel;
		target[1] += (-cam.right[1] * dx + cam.up[1] * dy) * worldPerPixel;
		target[2] += (-cam.right[2] * dx + cam.up[2] * dy) * worldPerPixel;
	}

	/** 光标射线与过 target 的焦平面的交点，用于双击对准。 */
	function pointUnderCursor(event) {
		const rect = canvasRect();
		const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
		const ndcY = 1 - ((event.clientY - rect.top) / rect.height) * 2;
		const cam = cameraBasisFor(state.camera);
		const tanHalf = Math.tan(view.fov / 2);
		const aspect = view.w / Math.max(1, view.h);
		let dir = [
			cam.fwd[0] + cam.right[0] * ndcX * tanHalf * aspect + cam.up[0] * ndcY * tanHalf,
			cam.fwd[1] + cam.right[1] * ndcX * tanHalf * aspect + cam.up[1] * ndcY * tanHalf,
			cam.fwd[2] + cam.right[2] * ndcX * tanHalf * aspect + cam.up[2] * ndcY * tanHalf,
		];
		const length = Core.vlen(dir[0], dir[1], dir[2]);
		if (length < 1e-6) return null;
		dir = [dir[0] / length, dir[1] / length, dir[2] / length];
		const denom = dir[0] * cam.fwd[0] + dir[1] * cam.fwd[1] + dir[2] * cam.fwd[2];
		if (denom < 0.15) return null;
		const distance = state.camera.dist / denom;
		if (!Number.isFinite(distance) || distance <= 0) return null;
		return [
			cam.pos[0] + dir[0] * distance,
			cam.pos[1] + dir[1] * distance,
			cam.pos[2] + dir[2] * distance,
		];
	}

	/** 光标附近的粒子：画面上离光标最近、屏幕尺寸最大的那颗。 */
	function pickUnderCursor(event) {
		const buffer = state.lastBuffer;
		if (!buffer || buffer.count === 0) return null;
		const rect = canvasRect();
		const mx = event.clientX - rect.left;
		const my = event.clientY - rect.top;
		const cam = cameraBasisFor(state.camera);
		let best = null;
		let bestScore = 0;
		for (let i = 0; i < buffer.count; i++) {
			const p = project(cam, buffer.x[i], buffer.y[i], buffer.z[i]);
			if (!p) continue;
			const distance = Math.hypot(proj[0] - mx, proj[1] - my);
			if (distance > 24) continue;
			const score = buffer.size[i] / (distance + 4);
			if (score > bestScore) {
				bestScore = score;
				best = [buffer.x[i], buffer.y[i], buffer.z[i]];
			}
		}
		return best;
	}

	/** 滚轮只改到目标的距离，观察中心不动：地板、坐标轴都不会跟着漂。 */
	function zoomAt(event) {
		const factor = Math.exp(event.deltaY * 0.0016);
		state.camera.dist = clamp(state.camera.dist * factor, 0.25, 220);
	}

	/** 双击把观察中心对到光标处（对到粒子本身）。 */
	function focusAt(event) {
		const focus = pickUnderCursor(event) || pointUnderCursor(event);
		if (!focus) return;
		state.camera.target = focus;
	}

	/** 某档间距下要画的网格线坐标，起点对齐到 step 的整数倍。 */
	function gridLines(distance, step) {
		const half = clamp(distance * 3, 24, 160);
		const start = Math.ceil(-half / step) * step;
		const lines = [];
		for (let i = start; i <= half + 1e-6; i += step) lines.push(i);
		return lines;
	}

	function resize() {
		const rect = canvas.parentElement.getBoundingClientRect();
		view.w = Math.max(120, Math.round(rect.width));
		view.h = Math.max(120, Math.round(rect.height));
		view.dpr = Math.min(2, window.devicePixelRatio || 1);
		canvas.width = Math.round(view.w * view.dpr);
		canvas.height = Math.round(view.h * view.dpr);
		view.focal = (view.h / 2) / Math.tan(view.fov / 2);
	}

	function drawBackground(cam) {
		const sky = ctx.createLinearGradient(0, 0, 0, view.h);
		sky.addColorStop(0, '#1c1f22');
		sky.addColorStop(0.55, '#212528');
		sky.addColorStop(1, '#262a2d');
		ctx.fillStyle = sky;
		ctx.fillRect(0, 0, view.w, view.h);

		// 远处地平线的一点光
		const glow = ctx.createRadialGradient(view.w * 0.5, view.h * 0.62, 0, view.w * 0.5, view.h * 0.62, view.w * 0.55);
		glow.addColorStop(0, 'rgba(255,255,255,.035)');
		glow.addColorStop(1, 'rgba(255,255,255,0)');
		ctx.fillStyle = glow;
		ctx.fillRect(0, 0, view.w, view.h);

		if (!state.showGrid) return;

		// 地面网格：两级间距交叉淡入，跨阈值时不会突然变密或变稀
		const gridY = state.useGround ? (state.groundY || 0) : 0;
		const cameraDistance = state.cameraView.dist;
		const half = clamp(cameraDistance * 3, 24, 160);
		const level = clamp(Math.log2(Math.max(cameraDistance, 0.5) / 6), 0, 4);
		const coarse = Math.pow(2, Math.floor(level));
		const fine = coarse * 2;
		const blend = level - Math.floor(level);
		const drawGrid = (step, weight) => {
			if (weight <= 0.004) return;
			// 从 step 的整数倍起画：half 随距离连续变化，若从 -half 起画，整张网格会跟着滑动
			for (const i of gridLines(cameraDistance, step)) {
				const fade = 1 - clamp(Math.abs(i) / half, 0, 1);
				const alpha = ((0.03 + fade * 0.12) * weight).toFixed(3);
				const style = `rgba(120,160,90,${alpha})`;
				drawWorldLine(cam, [i, gridY, -half], [i, gridY, half], style);
				drawWorldLine(cam, [-half, gridY, i], [half, gridY, i], style);
			}
		};
		drawGrid(coarse, 1 - blend);
		drawGrid(fine, blend);

		// 地面平面（splash 检测面）
		if (state.useGround) {
			const gy = state.groundY || 0;
			const clipped = clipPolygonNear(cam, [[-14, gy, -14], [14, gy, -14], [14, gy, 14], [-14, gy, 14]]);
			if (clipped.length >= 3) {
				ctx.beginPath();
				for (let i = 0; i < clipped.length; i++) {
					const p = project(cam, clipped[i][0], clipped[i][1], clipped[i][2]);
					if (!p) continue;
					if (i === 0) ctx.moveTo(proj[0], proj[1]);
					else ctx.lineTo(proj[0], proj[1]);
				}
				ctx.closePath();
				ctx.fillStyle = 'rgba(255,255,255,.045)';
				ctx.fill();
				ctx.strokeStyle = 'rgba(255,255,255,.16)';
				ctx.lineWidth = 1.5;
				ctx.stroke();
			}
		}

		// 原点坐标轴
		const origin = state.origin || [0, 0, 0];
		// 轴长固定，画面里只有相机在动；贴得太近时淡出
		const axisLength = 3.2;
		const axisFade = clamp((cameraDistance - 0.35) / 0.5, 0, 1);
		const axes = [
			[[axisLength, 0, 0], `rgba(220,90,90,${(0.75 * axisFade).toFixed(3)})`],
			[[0, axisLength, 0], `rgba(140,210,90,${(0.75 * axisFade).toFixed(3)})`],
			[[0, 0, axisLength], `rgba(110,170,240,${(0.75 * axisFade).toFixed(3)})`],
		];
		for (const [dir, color] of axes) {
			drawWorldLine(cam, origin, [origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]], color, 1.6);
			const tip = project(cam, origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]);
			if (!tip) continue;
			ctx.fillStyle = color;
			ctx.beginPath();
			ctx.arc(proj[0], proj[1], 2.4, 0, Math.PI * 2);
			ctx.fill();
		}
	}

	/** 深度分桶，避免每帧对几万个粒子做比较排序。 */
	const buckets = Array.from({ length: 96 }, () => []);
	let bucketStamp = new Int32Array(0);
	let bucketIndex = new Int32Array(0);

	function drawParticles(cam, buffer, bound) {
		if (!buffer || buffer.count === 0) return 0;
		const appearance = bound.appearance;
		// 「原色」预览：强制普通混合，避免叠加把颜色刷成白色
		const additive = appearance.blend === 'additive' && !state.trueColor;
		const stretch = appearance.stretch.at(state.age);
		const stretchVec = stretch > 0 && state.playback ? state.playback.stretchVector(state.age) : null;
		const stretched = stretchVec && (stretchVec[0] ** 2 + stretchVec[1] ** 2 + stretchVec[2] ** 2) > 1e-6;
		const spin = appearance.spin.at(state.age);
		const scale = state.playback ? state.playback.scale : 1;
		const ox = state.origin[0], oy = state.origin[1], oz = state.origin[2];
		const plan = buildSpritePlan(appearance, state.age);

		let maxCount = 9000;
		const step = Math.max(1, Math.ceil(buffer.count / maxCount));

		ctx.globalCompositeOperation = additive ? 'lighter' : 'source-over';

		const n = Math.ceil(buffer.count / step);
		if (n === 0) return 0;

		if (additive) {
			for (let i = 0; i < buffer.count; i += step) {
				const wx = ox + (buffer.x[i] - ox) * scale;
				const wy = oy + (buffer.y[i] - oy) * scale;
				const wz = oz + (buffer.z[i] - oz) * scale;
				const p = project(cam, wx, wy, wz);
				if (!p) continue;
				const sx = proj[0], sy = proj[1], depth = proj[2], sc = proj[3];
				const sprite = textureFor(
					plan.fixed !== null ? plan.fixed : (plan.files ? particleVariantFile(plan.files, i) : null),
					plan.shape, buffer.argb[i]);
				// 贴图小于 64 时按原始像素显示，避免细碎高光被缩没
				const minSize = sprite.width < 64 ? sprite.width : 2;
				const size = snapTextureSize(sprite, Math.max(minSize, buffer.size[i] * scale * sc));
				ctx.globalAlpha = clamp(buffer.alpha[i], 0, 1);
				if (spin !== 0) {
					ctx.save();
					ctx.translate(sx, sy);
					ctx.rotate(spin * state.age * DEG);
					ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
					ctx.restore();
				} else {
					ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
				}
				if (stretched) drawStretch(cam, sprite, wx, wy, wz, stretchVec, stretch, size, buffer.alpha[i], ox, oy, oz, scale);
			}
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = 'source-over';
			return n;
		}

		// alpha 混合：按深度从远到近
		if (bucketStamp.length < n) bucketStamp = new Int32Array(n);
		if (bucketIndex.length < n) bucketIndex = new Int32Array(n);
		for (const list of buckets) list.length = 0;
		let zMin = Infinity, zMax = -Infinity;
		const depths = new Float32Array(n);
		let k = 0;
		for (let i = 0; i < buffer.count; i += step, k++) {
			const wx = ox + (buffer.x[i] - ox) * scale;
			const wy = oy + (buffer.y[i] - oy) * scale;
			const wz = oz + (buffer.z[i] - oz) * scale;
			const p = project(cam, wx, wy, wz);
			const depth = p ? proj[2] : -1;
			depths[k] = depth;
			if (depth > 0) {
				if (depth < zMin) zMin = depth;
				if (depth > zMax) zMax = depth;
			}
			bucketStamp[k] = i;
		}
		const span = Math.max(1e-4, zMax - zMin);
		for (let j = 0; j < n; j++) {
			if (depths[j] <= 0) continue;
			const bi = clamp(Math.floor((depths[j] - zMin) / span * 95), 0, 95);
			buckets[95 - bi].push(j);
		}
		for (let b = 0; b < 96; b++) {
			const list = buckets[b];
			for (let li = 0; li < list.length; li++) {
				const j = list[li];
				const i = bucketStamp[j];
				const wx = ox + (buffer.x[i] - ox) * scale;
				const wy = oy + (buffer.y[i] - oy) * scale;
				const wz = oz + (buffer.z[i] - oz) * scale;
				const p = project(cam, wx, wy, wz);
				if (!p) continue;
				const sx = proj[0], sy = proj[1], sc = proj[3];
				const sprite = textureFor(
					plan.fixed !== null ? plan.fixed : (plan.files ? particleVariantFile(plan.files, i) : null),
					plan.shape, buffer.argb[i]);
				const minSize = sprite.width < 64 ? sprite.width : 2;
				const size = snapTextureSize(sprite, Math.max(minSize, buffer.size[i] * scale * sc));
				ctx.globalAlpha = clamp(buffer.alpha[i], 0, 1);
				ctx.drawImage(sprite, sx - size / 2, sy - size / 2, size, size);
				if (stretched) drawStretch(cam, sprite, wx, wy, wz, stretchVec, stretch, size, buffer.alpha[i], ox, oy, oz, scale);
			}
		}
		ctx.globalAlpha = 1;
		return n;
	}

	/**
	 * 小尺寸贴图（原版多为 8×8 或 16×16）按整数倍放大，
	 * 让每个贴图像素落在整数个屏幕像素上，放大后仍是清晰的方块边缘。
	 */
	function snapTextureSize(sprite, size) {
		const natural = sprite.width;
		if (natural < 4 || natural > 32) return size;
		return natural * Math.max(1, Math.round(size / natural));
	}

	/** appearance.stretch：沿速度方向补 2 段递减的面片，与渲染器里的 3 段一致。 */
	function drawStretch(cam, sprite, wx, wy, wz, vec, stretch, size, alpha, ox, oy, oz, scale) {
		for (let segment = 1; segment < 3; segment++) {
			const f = segment / 3;
			const tx = wx - vec[0] * stretch * f;
			const ty = wy - vec[1] * stretch * f;
			const tz = wz - vec[2] * stretch * f;
			const p = project(cam, tx, ty, tz);
			if (!p) continue;
			const s2 = size * (1 - f * 0.4);
			ctx.globalAlpha = clamp(alpha * (1 - f * 0.6), 0, 1);
			ctx.drawImage(sprite, proj[0] - s2 / 2, proj[1] - s2 / 2, s2, s2);
		}
	}

	// ───────────────────────── 播放循环 ─────────────────────────
	function rebuildPlayback() {
		const bound = state.bound;
		if (!bound) { state.playback = null; return; }
		const origin = [0, 0, 0];
		state.origin = origin;
		const playback = new Fx.Playback(bound, state.seed, origin, {
			scale: 1,
			groundY: state.useGround ? state.groundY : null,
			viewYaw: state.camera.yaw + 180,
			viewPitch: -state.camera.pitch,
		});
		state.playback = playback;
		state.splashAcc = 0;
		// 溅射、碰撞与粒子消失都发生在世界的地面上；预览没有方块，用地面平面代替。
		// 切模板时按新定义重算高度，避免沿用上一个模板的地面。
		if (state.useGround) {
			state.groundY = autoGroundY();
			state.playback.groundY = state.groundY;
			state.playback.resetSplash();
		} else if (wantsGround(state.def)) {
			enableGround(true);
		}
		if (state.age > 0) {
			if (!state.def.loop && state.age >= state.def.duration) playback.stop(state.def.duration);
		}
	}

	function ensureBound() {
		if (!state.dirty) return;
		state.dirty = false;
		const result = Fx.bind(state.def);
		state.bound = result.bound;
		state.problems = result.problems;
		rebuildPlayback();
		updateChrome();
		updateOutput();
	}

	function restart() {
		state.age = 0;
		rebuildPlayback();
		state.playing = true;
		updateTransport();
	}

	function loop(now) {
		const dt = state.lastFrame ? clamp((now - state.lastFrame) / 1000, 0, 0.05) : 0;
		state.lastFrame = now;
		if (dt > 0) state.fps = state.fps ? state.fps * 0.9 + (1 / dt) * 0.1 : 1 / dt;

		ensureBound();
		updateCamera(dt);

		const duration = state.def.duration;
		if (state.playing && state.playback) {
			state.age += dt * state.speed;
			if (!state.def.loop && state.age >= duration) {
				if (state.previewLoop) {
					state.age = 0;
					rebuildPlayback();
				} else {
					state.age = duration;
					state.playing = false;
					state.playback.stop(duration);
					updateTransport();
				}
			}
			state.splashAcc += dt * state.speed;
			if (state.splashAcc >= 0.05) {
				state.splashAcc = 0;
				if (state.playback) state.playback.tickSplash(state.age);
			}
		}

		render(now);
		requestAnimationFrame(loop);
	}

	function render(now) {
		const cam = cameraBasis();
		ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
		drawBackground(cam);
		// 原版粒子贴图是像素图：最近邻采样，放大后仍是方块状的像素边缘
		ctx.imageSmoothingEnabled = false;

		let shown = 0;
		if (state.playback && state.bound) {
			const buffer = state.playback.frame(state.age);
			state.lastBuffer = buffer;
			shown = drawParticles(cam, buffer, state.bound);
			$('#hudCount').textContent = buffer.count;
			$('#hudBudget').textContent = state.playback.budgetParticles;
			const trailRow = $('#hudTrailRow');
			const trailCount = state.playback.trailMaxParticles;
			trailRow.hidden = !trailCount;
			if (trailCount) $('#hudTrail').textContent = trailCount;
			$('#hudStride').textContent = Math.max(1, Math.ceil(buffer.count / 9000));
		} else {
			$('#hudCount').textContent = '0';
			$('#hudBudget').textContent = '0';
			$('#hudStride').textContent = '1';
		}
		$('#hudFps').textContent = state.fps ? Math.round(state.fps) : '–';
		$('#hudTime').textContent = state.age.toFixed(2) + 's';
		updateTransportLabel();
	}

	// ───────────────────────── 控件 ─────────────────────────
	function row(labelText, docText, control, opts) {
		opts = opts || {};
		const label = h('div', { class: 'row-label' }, labelText);
		const main = h('div', { class: 'row-main' }, label, control.el);
		const wrap = h('div', { class: 'row' }, main);
		if (docText) wrap.append(h('div', { class: 'row-doc' + (opts.warn ? ' warn' : '') }, docText));
		if (control.scrub) {
			label.classList.add('scrub');
			label.title = '左右拖动调整数值（Shift ×10，Alt ×0.1）';
			label.addEventListener('pointerdown', (event) => {
				event.preventDefault();
				label.setPointerCapture(event.pointerId);
				const startX = event.clientX;
				const startValue = control.get();
				if (typeof startValue !== 'number') return;
				const move = (ev) => {
					const mul = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
					control.set(startValue + (ev.clientX - startX) * control.step * mul);
					control.sync && control.sync();
				};
				const up = () => {
					label.removeEventListener('pointermove', move);
					label.removeEventListener('pointerup', up);
				};
				label.addEventListener('pointermove', move);
				label.addEventListener('pointerup', up);
			});
		}
		return { el: wrap, control, label };
	}

	function stepFor(min, max, fallback) {
		if (min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max) && max > min) {
			return Math.max(1e-4, (max - min) / 200);
		}
		return fallback || 0.1;
	}

	/** 数值控件：可键入，也可拖左侧标签改值；allowExpr 时接受 t/d/u/n 表达式。 */
	function numControl(opts) {
		const input = h('input', {
			class: 'num txt' + (opts.allowExpr ? ' expr' : ''),
			spellcheck: 'false',
			inputmode: 'decimal',
		});
		const min = opts.min;
		const max = opts.max;
		const integer = !!opts.integer;
		let value = opts.value;

		const format = (v) => {
			if (typeof v === 'string') return v;
			if (!Number.isFinite(v)) return '0';
			if (integer) return String(Math.round(v));
			const scaled = Math.round(v * 1000) / 1000;
			return String(scaled);
		};
		const apply = (raw, silent) => {
			let next;
			if (opts.allowExpr && typeof raw === 'string' && !/^\s*-?\d*\.?\d+(?:[eE][+-]?\d+)?\s*$/.test(raw)) {
				next = raw.trim() === '' ? 0 : raw.trim();
			} else {
				const parsed = Number(raw);
				if (!Number.isFinite(parsed)) return;
				next = integer ? Math.round(parsed) : parsed;
				if (min !== undefined && min !== null) next = Math.max(min, next);
				if (max !== undefined && max !== null) next = Math.min(max, next);
			}
			value = next;
			opts.onChange(next);
			if (!silent) commit();
		};

		input.value = format(value);
		input.addEventListener('input', () => apply(input.value, true));
		input.addEventListener('change', () => {
			apply(input.value, false);
			input.value = format(value);
		});
		input.addEventListener('keydown', (event) => {
			if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
			if (typeof value !== 'number') return;
			event.preventDefault();
			const step = stepFor(min, max, 0.1) * (event.shiftKey ? 10 : 1);
			const next = value + (event.key === 'ArrowUp' ? step : -step);
			value = clamp(next, min === undefined || min === null ? -Infinity : min, max === undefined || max === null ? Infinity : max);
			input.value = format(value);
			opts.onChange(value);
			commit();
		});

		return {
			el: input,
			step: stepFor(min, max, 0.1),
			get: () => value,
			set: (v) => {
				value = integer ? Math.round(v) : Math.round(v * 1000) / 1000;
				if (min !== undefined && min !== null) value = Math.max(min, value);
				if (max !== undefined && max !== null) value = Math.min(max, value);
				input.value = format(value);
				opts.onChange(value);
				commit();
			},
			sync: () => { input.value = format(value); },
		};
	}

	function textControl(opts) {
		const input = h('input', { class: 'txt', spellcheck: 'false', value: opts.value || '' });
		input.addEventListener('input', () => { opts.onChange(input.value); commit(); });
		return { el: input, get: () => input.value, set: (v) => { input.value = v; opts.onChange(v); commit(); } };
	}

	function toggleControl(opts) {
		const input = h('input', { type: 'checkbox' });
		input.checked = !!opts.value;
		input.addEventListener('change', () => { opts.onChange(input.checked); commit(); });
		const el = h('label', { class: 'toggle' }, input, h('span', {}, opts.text || ''));
		return { el, get: () => input.checked, set: (v) => { input.checked = !!v; opts.onChange(!!v); commit(); } };
	}

	function selectControl(opts) {
		const select = h('select', { class: 'sel' });
		for (const option of opts.options) {
			const [value, label] = Array.isArray(option) ? option : [option, option];
			select.append(h('option', { value }, label));
		}
		select.value = opts.value;
		select.addEventListener('change', () => { opts.onChange(select.value); commit({ structure: !!opts.restructure }); });
		return { el: select, get: () => select.value, set: (v) => { select.value = v; opts.onChange(v); commit(); } };
	}

	function segmentedControl(opts) {
		const el = h('div', { class: 'seg' });
		const buttons = opts.options.map(([value, label]) =>
			h('button', {
				class: value === opts.value ? 'on' : '',
				onclick: () => {
					for (const b of buttons) b.classList.toggle('on', b.dataset.value === value);
					opts.onChange(value);
					commit({ structure: !!opts.restructure });
				},
				'data-value': value,
			}, label));
		el.append(...buttons);
		return { el };
	}

	function vecControl(opts) {
		const el = h('div', { class: 'vec' });
		const axisNames = opts.labels || ['X', 'Y', 'Z'];
		const controls = [];
		opts.value.forEach((component, index) => {
			const ctl = numControl({
				value: component,
				step: opts.step,
				onChange: (v) => {
					const next = controls.map((c) => c.get());
					next[index] = v;
					opts.onChange(next);
				},
			});
			controls.push(ctl);
			el.append(h('div', { class: 'axis' }, h('span', {}, axisNames[index]), ctl.el));
		});
		return { el, get: () => controls.map((c) => c.get()) };
	}

	const MC_COLORS = [
		'#FFFFFF', '#FFD36E', '#FFB347', '#FF8B3D', '#FF5A1F', '#FF3B6B', '#FF7AD9', '#C77DFF', '#8E7BFF',
		'#6EA8FF', '#7FD4FF', '#8AF0FF', '#66E0FF', '#9EE7FF', '#B7C9FF', '#8FB8FF', '#B1DC58', '#42A500',
	];

	function colorControl(opts) {
		const color = h('input', { type: 'color', value: opts.value || '#ffffff' });
		const text = h('input', { class: 'txt', value: opts.value || '#FFFFFF', spellcheck: 'false', style: 'width:88px' });
		const wrap = h('div', { class: 'color-ctl' }, color, text);
		const swatches = h('div', { class: 'swatches' },
			MC_COLORS.map((c) => h('button', {
				title: c,
				style: `background:${c}`,
				onclick: () => set(c),
			})));
		const body = h('div', {}, wrap, swatches);
		function set(value) {
			color.value = value.length === 7 ? value : '#ffffff';
			text.value = value;
			opts.onChange(value);
			commit();
		}
		color.addEventListener('input', () => { text.value = color.value.toUpperCase(); opts.onChange(color.value.toUpperCase()); commit(); });
		text.addEventListener('change', () => {
			let v = text.value.trim();
			if (!v.startsWith('#')) v = '#' + v;
			if (!/^#[0-9a-fA-F]{6}$/.test(v)) { text.value = opts.value; return; }
			set(v.toUpperCase());
		});
		return { el: body, get: () => text.value, set };
	}

	/** 曲线编辑器：拖点改值，空白处点击加点，右键删点。 */
	function curveControl(opts) {
		const wrap = h('div', { class: 'curve-editor' });
		const svg = document.createElementNS(SVG_NS, 'svg');
		const foot = h('div', { class: 'curve-editor-foot' });
		const rangeHint = h('span', {}, 'u 0→1，点右键删除');
		const resetBtn = h('button', {
			type: 'button',
			onclick: () => {
				points = opts.defaultPoints.slice();
				render();
				emit();
			},
		}, '重置');
		foot.append(rangeHint, resetBtn);
		wrap.append(svg, foot);

		let points = opts.value.map((v, i) => (i % 2 === 0 ? clamp(v, 0, 1) : clamp(v, 0, 1)));
		if (points.length < 4) points = opts.defaultPoints.slice();

		function emit() {
			opts.onChange(points.slice());
			commit();
		}

		function layout() {
			const rect = svg.getBoundingClientRect();
			const w = Math.max(120, Math.round(rect.width));
			const hgt = Math.max(40, Math.round(rect.height));
			svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
			return { w, hgt };
		}

		function render() {
			const { w, hgt } = layout();
			svg.innerHTML = '';
			for (let i = 1; i < 4; i++) {
				svg.append(svgEl('line', {
					x1: w * i / 4, y1: 0, x2: w * i / 4, y2: hgt,
					stroke: '#e5e8db', 'stroke-width': 1,
				}));
			}
			svg.append(svgEl('line', { x1: 0, y1: hgt - 1, x2: w, y2: hgt - 1, stroke: '#3a4146', 'stroke-width': 1 }));
			const pts = [];
			for (let i = 0; i < points.length; i += 2) pts.push([points[i] * w, (1 - points[i + 1]) * hgt]);
			svg.append(svgEl('path', {
				d: pts.map((p, i) => (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' '),
				fill: 'none', stroke: '#57b52b', 'stroke-width': 1.8,
			}));
			pts.forEach((p, index) => {
				const circle = svgEl('circle', { cx: p[0], cy: p[1], r: 3.6, fill: '#22262a', stroke: '#57b52b', 'stroke-width': 1.6 });
				circle.style.cursor = 'grab';
				circle.dataset.index = String(index * 2);
				svg.append(circle);
			});
		}

		function svgEl(tag, attrs) {
			const node = document.createElementNS(SVG_NS, tag);
			for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
			return node;
		}

		function coords(event) {
			const rect = svg.getBoundingClientRect();
			return {
				u: clamp((event.clientX - rect.left) / rect.width, 0, 1),
				v: clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1),
			};
		}

		svg.addEventListener('contextmenu', (event) => {
			event.preventDefault();
			const target = event.target.closest('circle');
			if (!target) return;
			const index = Number(target.dataset.index);
			if (points.length <= 4) { toast('曲线至少保留两个点'); return; }
			points.splice(index, 2);
			render();
			emit();
		});

		svg.addEventListener('pointerdown', (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			try { svg.setPointerCapture(event.pointerId); } catch (err) { /* 合成事件没有真实指针 */ }
			const { u, v } = coords(event);
			let index = -1;
			const target = event.target.closest('circle');
			if (target) {
				index = Number(target.dataset.index);
			} else {
				// 找最近的线段插入，保持 u 递增
				let insert = points.length;
				for (let i = 0; i < points.length; i += 2) {
					if (points[i] > u) { insert = i; break; }
				}
				points.splice(insert, 0, u, v);
				index = insert;
			}
			const move = (ev) => {
				const c = coords(ev);
				points[index] = c.u;
				points[index + 1] = c.v;
				// 拖动时保持顺序
				render();
				opts.onChange(points.slice());
				state.dirty = true;
			};
			const up = () => {
				svg.removeEventListener('pointermove', move);
				window.removeEventListener('pointerup', up);
				sortPoints();
				render();
				emit();
			};
			svg.addEventListener('pointermove', move);
			window.addEventListener('pointerup', up);
			render();
		});

		function sortPoints() {
			const pairs = [];
			for (let i = 0; i < points.length; i += 2) pairs.push([points[i], points[i + 1]]);
			pairs.sort((a, b) => a[0] - b[0]);
			points = pairs.flat();
		}

		render();
		curveRenderers.add(render);
		return { el: wrap };
	}

	/** 当前生效的颜色条：有渐变用渐变，否则单一基色。 */
	function colorRamp(appearance) {
		const raw = appearance.colorByAge;
		const stops = [];
		if (Array.isArray(raw)) {
			for (const pair of raw) {
				if (Array.isArray(pair) && pair.length >= 2) stops.push([Number(pair[0]), String(pair[1])]);
			}
		}
		if (stops.length >= 2) return { stops: stops.sort((a, b) => a[0] - b[0]), gradient: true };
		const base = typeof appearance.color === 'string' ? appearance.color : '#FFFFFF';
		return { stops: [[0, base], [1, base]], gradient: false };
	}

	function colorRampControl() {
		const bar = h('div', { class: 'ramp-bar' });
		const legend = h('div', { class: 'ramp-legend' });
		const wrap = h('div', {}, bar, legend);

		function paint() {
			const { stops, gradient } = colorRamp(state.def.appearance);
			bar.style.background = 'linear-gradient(90deg,' +
				stops.map(([u, color]) => `${color} ${(clamp(u, 0, 1) * 100).toFixed(1)}%`).join(',') + ')';
			legend.innerHTML = '';
			for (const [u, color] of stops.slice(0, 4)) {
				legend.append(h('span', {}, `${u.toFixed(2)} ${color}`));
			}
			legend.append(h('span', { class: 'ramp-note' }, gradient ? '按年龄渐变，不含透明度' : '单一基色，不含透明度'));
		}

		paint();
		liveRefreshers.add(paint);
		return { el: wrap };
	}

	/** 颜色渐变：一串 [u, "#RRGGBB"]。 */
	function gradientControl(opts) {
		const list = h('div', { class: 'gradient-list' });
		const bar = h('div', { class: 'gradient-bar' });
		const addBtn = h('button', {
			class: 'btn btn-mini',
			style: 'margin-top:4px',
			onclick: () => {
				stops.push([clamp((stops[stops.length - 1]?.[0] ?? 1) * 0.5 + 0.5, 0, 1), '#FFFFFF']);
				stops.sort((a, b) => a[0] - b[0]);
				render();
				emit();
			},
		}, '+ 添加渐变点');
		const wrap = h('div', {}, bar, list, addBtn);
		let stops = (opts.value || []).map((s) => [Number(s[0]), String(s[1])]);

		function emit() {
			opts.onChange(stops.length >= 2
				? stops.map((s) => [Math.round(s[0] * 1000) / 1000, s[1]]).sort((a, b) => a[0] - b[0]) : null);
			commit();
		}

		function render() {
			list.innerHTML = '';
			bar.style.background = stops.length >= 2
				? 'linear-gradient(90deg,' + stops.map((s) => `${s[1]} ${(s[0] * 100).toFixed(1)}%`).join(',') + ')'
				: '#eee';
			stops.forEach((stop, index) => {
				const color = h('input', { type: 'color', value: stop[1] });
				const range = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: stop[0] });
				const label = h('span', { class: 'u' }, stop[0].toFixed(2));
				const del = h('button', { title: '删除', onclick: () => { stops.splice(index, 1); render(); emit(); } }, '×');
				color.addEventListener('input', () => { stop[1] = color.value.toUpperCase(); render(); emit(); });
				range.addEventListener('input', () => {
					stop[0] = Number(range.value);
					label.textContent = stop[0].toFixed(2);
					bar.style.background = 'linear-gradient(90deg,' + stops.map((s) => `${s[1]} ${(s[0] * 100).toFixed(1)}%`).join(',') + ')';
					emit();
				});
				list.append(h('div', { class: 'gradient-stop' }, range, label, color, del));
			});
		}

		render();
		return { el: wrap };
	}

	function optionalGradientControl(value, onChange, base) {
		const enabled = Array.isArray(value) && value.length >= 2;
		const toggle = toggleControl({ value: enabled, text: enabled ? '开' : '关', onChange: (on) => {
			onChange(on ? [[0, base], [1, '#72AEFF']] : null);
			refreshSections();
		} });
		const wrap = h('div', {}, toggle.el);
		if (enabled) wrap.append(gradientControl({ value, onChange }).el);
		return { el: wrap };
	}

	function chipsControl(opts) {
		const all = opts.options;
		let selected = new Set(opts.value);
		const el = h('div', { class: 'chip-row' });
		for (const option of all) {
			const btn = h('button', {
				class: 'chip-multi' + (selected.has(option) ? ' on' : ''),
				onclick: () => {
					if (selected.has(option)) selected.delete(option);
					else selected.add(option);
					btn.classList.toggle('on', selected.has(option));
					opts.onChange(Array.from(selected));
					commit();
				},
			}, option);
			el.append(btn);
		}
		return { el };
	}

	const FEATURED_SPRITES = [
		'minecraft:generic_0', 'minecraft:generic_1', 'minecraft:glitter_0', 'minecraft:glow',
		'minecraft:spark_0', 'minecraft:spark_1', 'minecraft:splash_0', 'minecraft:end_rod',
		'minecraft:crit', 'minecraft:flame', 'minecraft:smoke', 'minecraft:note',
	];

	function spriteHint(id) {
		const entry = SPRITE_ENTRIES.get(id);
		if (!entry || entry.files.length === 0) return '图集里没有这张贴图，预览用程序化形状代替。';
		const source = entry.source ? `（${entry.source}）` : '';
		return `已载入 ${entry.files.length} 张图${source}`;
	}

	/** 贴图缩略图：棋盘底 + 最近邻放大，用来确认引用的到底是哪张图。 */
	function spritePreview(spriteId) {
		const box = h('div', { class: 'sprite-preview' });

		function paint() {
			box.innerHTML = '';
			const entry = SPRITE_ENTRIES.get(spriteId);
			if (!entry || entry.files.length === 0) {
				const shape = window.APShapes.shapeFor(spriteId);
				const canvas = document.createElement('canvas');
				canvas.width = canvas.height = 40;
				const g = canvas.getContext('2d');
				g.imageSmoothingEnabled = false;
				g.drawImage(window.APShapes.makeSprite(shape), 0, 0, 40, 40);
				box.append(canvas, h('span', { class: 'sprite-meta' }, `没有这张贴图，用程序化形状「${shape}」代替`));
				return;
			}
			for (const file of entry.files.slice(0, 4)) {
				const canvas = document.createElement('canvas');
				canvas.width = canvas.height = 40;
				const g = canvas.getContext('2d');
				for (let y = 0; y < 40; y += 10) {
					for (let x = 0; x < 40; x += 10) {
						g.fillStyle = ((x / 10 + y / 10) % 2) ? '#33392b' : '#22271d';
						g.fillRect(x, y, 10, 10);
					}
				}
				const record = imageFor(file);
				if (record.ready && record.img) {
					g.imageSmoothingEnabled = false;
					g.drawImage(record.img, 0, 0, 40, 40);
				}
				box.append(canvas);
			}
			const first = imageCache.get(entry.files[0]);
			const sizeText = first && first.ready && first.img ? `${first.img.naturalWidth}×${first.img.naturalHeight}` : '加载中';
			const more = entry.files.length > 1 ? `（共 ${entry.files.length} 张）` : '';
			box.append(h('span', { class: 'sprite-meta' },
				`${entry.files[0]}${more} · ${sizeText} · ${entry.source}`));
			for (const file of entry.files.slice(0, 4)) {
				const record = imageCache.get(file);
				if (record && !record.ready && !record.failed) {
					record.waiters = record.waiters || [];
					record.waiters.push(paint);
					break;
				}
			}
		}

		paint();
		return box;
	}

	/** 贴图选择：常用 id 分组 + 已载入贴图分组 + 任意 id 输入。 */
	function spriteControl(opts) {
		const custom = h('input', { class: 'txt', value: opts.value, spellcheck: 'false' });
		const select = h('select', { class: 'sel' });
		select.append(h('optgroup', { label: '常用 id' },
			...FEATURED_SPRITES.map((id) => h('option', { value: id }, id.replace('minecraft:', '')))));
		const withFiles = Array.from(SPRITE_ENTRIES.entries()).filter(([, entry]) => entry.files.length > 0);
		if (withFiles.length) {
			select.append(h('optgroup', { label: `已载入贴图（${withFiles.length}）` },
				...withFiles.map(([id, entry]) => h('option', { value: id },
					id.replace('minecraft:', '') + (entry.files.length > 1 ? ` ×${entry.files.length}` : '')))));
		}
		select.value = opts.value;
		let preview = spritePreview(opts.value);
		const refresh = (id) => {
			const next = spritePreview(id);
			preview.replaceWith(next);
			preview = next;
		};
		select.addEventListener('change', () => {
			custom.value = select.value;
			opts.onChange(select.value);
			refresh(select.value);
			commit();
		});
		custom.addEventListener('change', () => {
			opts.onChange(custom.value);
			refresh(custom.value);
			commit();
		});
		return { el: h('div', { class: 'vec', style: 'flex-direction:column;gap:3px' }, custom, select, preview) };
	}

	// ───────────────────────── Inspector ─────────────────────────
	const SECTIONS = [
		{ id: 'base', icon: 'i-clock', title: '基础', note: () => `${fmtNum(state.def.duration, 2)}s${state.def.loop ? ' · 循环' : ''}` },
		{ id: 'params', icon: 'i-sliders', title: '样式参数', note: () => styleOf(state.def).title },
		{ id: 'emission', icon: 'i-emission', title: '发射', note: () => `${state.def.emission.mode} · ${state.def.emission.count}` },
		{ id: 'physics', icon: 'i-gravity', title: '物理', note: () => `重力 ${fmtNum(state.def.physics.gravity[1], 1)}` },
		{ id: 'appearance', icon: 'i-palette', title: '外观', note: () => state.def.appearance.blend },
		{ id: 'trail', icon: 'i-trail', title: '轨迹', note: () => (state.def.trail ? `${state.def.trail.mode} ×${state.def.trail.cap}` : '关闭') },
		{ id: 'splash', icon: 'i-splash', title: '溅射', note: () => (state.def.splash ? `${state.def.splash.count} 颗` : '关闭') },
		{ id: 'visibility', icon: 'i-eye', title: '可见性', note: () => `${fmtNum(state.def.visibility.viewDistance, 0)} 格` },
		{ id: 'sub', icon: 'i-branch', title: '子效果', note: () => (state.def.subEffects.length ? `${state.def.subEffects.length} 条` : '关闭') },
	];

	const sectionNodes = new Map();

	function buildSectionShell(spec) {
		const body = h('div', { class: 'section-body' });
		const note = h('span', { class: 'sec-note' });
		const head = h('div', {
			class: 'section-head',
			onclick: () => {
				state.open[spec.id] = !state.open[spec.id];
				node.classList.toggle('open', !!state.open[spec.id]);
			},
		}, icon(spec.icon), h('b', {}, spec.title), note, icon('i-chevron', 'chev'));
		const node = h('section', { class: 'section' + (state.open[spec.id] ? ' open' : ''), 'data-section': spec.id }, head, body);
		sectionNodes.set(spec.id, { node, body, note, spec });
		return node;
	}

	function rebuildInspector() {
		const inspector = $('#inspector');
		liveRefreshers.clear();
		curveRenderers.clear();
		inspector.innerHTML = '';
		if (state.defPath.length) {
			const rootStyle = St.styleById(activeRoot().style);
			const trail = [h('button', { class: 'defpath-item', onclick: () => exitNested(0) },
				rootStyle ? rootStyle.title : '根定义')];
			state.defPath.forEach((frame, depth) => {
				trail.push(h('span', { class: 'defpath-sep' }, '›'));
				trail.push(h('button', {
					class: 'defpath-item' + (depth === state.defPath.length - 1 ? ' on' : ''),
					onclick: () => exitNested(depth + 1),
				}, `子效果 #${frame.index + 1}（${frame.parent.subEffects[frame.index].trigger}）`));
			});
			inspector.append(h('div', { class: 'defpath' }, h('span', { class: 'defpath-label' }, '嵌套'), trail));
		}
		for (const spec of SECTIONS) inspector.append(buildSectionShell(spec));
		refreshSections();
	}

	function refreshSections() {
		liveRefreshers.clear();
		curveRenderers.clear();
		for (const [id, entry] of sectionNodes) {
			entry.body.innerHTML = '';
			const builder = BUILDERS[id];
			if (builder) builder(entry.body);
			entry.note.textContent = entry.spec.note ? entry.spec.note() : '';
		}
	}

	function updateNotes() {
		for (const [, entry] of sectionNodes) {
			if (entry.spec.note) entry.note.textContent = entry.spec.note();
		}
	}

	// 各分区内容
	const BUILDERS = {
		sub(body) {
			const def = state.def;
			if (!Array.isArray(def.subEffects)) def.subEffects = [];

			const header = h('div', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' },
				h('button', {
					class: 'btn btn-mini btn-primary',
					onclick: () => {
						def.subEffects.push({ trigger: 'impact', id: '' });
						commit({ structure: true });
						updateOutput();
					},
				}, '+ 添加'),
				h('button', {
					class: 'btn btn-mini',
					title: '按当前样式新建一个空白效果，存进库并挂成子效果',
					onclick: () => createSubEffect(),
				}, '新建并挂上'),
				h('span', { class: 'sub-note', style: 'margin:0' }, '同一触发时机可以有多条。'));
			body.append(header);

			// 命名预设：点一下内联一份现成定义，之后照常逐项调
			const presetRow = h('div', { class: 'preset-tags', style: 'margin-top:6px' },
				h('span', { class: 'sub-note', style: 'margin:0' }, '预设'),
				Object.entries(Fx.SUB_EFFECT_PRESETS).map(([name, preset]) => h('span', {
					class: 'preset-tag',
					title: `内联一份「${name}」定义（${preset.trigger}）`,
					onclick: () => {
						def.subEffects.push({
							trigger: preset.trigger,
							effect: Fx.parseDefinition(preset.json),
						});
						commit({ structure: true });
						updateOutput();
					},
				}, name)));
			body.append(presetRow);

			if (!def.subEffects.length) {
				body.append(h('div', { class: 'sub-note' }, '添加子效果后，可以选择库中的定义或输入目标 id。'));
				return;
			}

			const libraryIds = state.library.map((entry) => entry.id);
			def.subEffects.forEach((entry, index) => {
				const card = h('div', { class: 'sub-card' });
				const title = h('div', { class: 'sub-title' },
					icon('i-branch'),
					h('span', {}, `#${index + 1}`),
					h('span', {
						class: 'del',
						style: 'margin-left:auto;cursor:pointer',
						title: '删除这条子效果',
						onclick: () => {
							def.subEffects.splice(index, 1);
							commit({ structure: true });
							updateOutput();
						},
					}, '×'));
				card.append(title);

				card.append(h('div', { style: 'display:flex;align-items:center;gap:5px;margin-top:5px;flex-wrap:wrap' },
					segmentedControl({
						value: entry.trigger,
						options: [['start', '开始'], ['end', '结束'], ['impact', '碰撞'], ['particle_end', '消失']],
						onChange: (value) => {
							entry.trigger = value;
							commit({ structure: true });
							updateOutput();
						},
					}).el));

				if (entry.effect) {
					const inlineStyle = St.styleById(entry.effect.style);
					card.append(h('div', { class: 'sub-meta' },
						`内联定义 · ${inlineStyle ? inlineStyle.title : entry.effect.style}`));
					card.append(h('div', { class: 'sub-actions' },
						h('button', { class: 'btn btn-mini btn-primary', onclick: () => enterNested(index) }, '编辑此效果')));
					body.append(card);
					return;
				}

				const target = libraryTarget(entry.id);
				const select = h('select', { class: 'sel', style: 'margin-top:5px' });
				select.append(h('option', { value: '' }, libraryIds.length ? '（从效果库选择）' : '（库为空）'));
				for (const id of libraryIds) select.append(h('option', { value: id }, id));
				select.value = target?.id ?? '';
				const custom = h('input', { class: 'txt', value: entry.id, spellcheck: 'false', style: 'margin-top:3px' });
				select.addEventListener('change', () => {
					if (!select.value) return;
					entry.id = referenceId(select.value);
					commit({ structure: true });
					updateOutput();
				});
				custom.addEventListener('change', () => {
					const id = custom.value.trim();
					if (id && !isValidId(id)) {
						toast(INVALID_ID_HINT, true);
						custom.value = entry.id;
						return;
					}
					entry.id = id ? referenceId(id) : '';
					commit({ structure: true });
					updateOutput();
				});
				card.append(h('div', { class: 'vec', style: 'flex-direction:column;gap:3px' }, select, custom));

				let targetStyle = target ? St.styleById(target.style) : null;
				if (!targetStyle && target) {
					try { targetStyle = St.styleById(Fx.parseDefinition(target.json).style); } catch (err) { targetStyle = null; }
				}
				card.append(h('div', { class: 'sub-meta' },
					target
						? `${targetStyle ? targetStyle.title : '未知样式'} · 已存入效果库`
						: (entry.id ? '本地效果库里没有这个 id' : '还没有选目标')));

				if (target) {
					card.append(h('div', { class: 'sub-actions' },
						h('button', { class: 'btn btn-mini', onclick: () => openLibraryEffect(target.id) }, '编辑此效果')));
				}
				if (entry.id && referenceId(entry.id) === referenceId(state.effectName)) {
					card.append(h('div', { class: 'sub-warn' }, '目标是当前效果自身，引用会形成循环。'));
				}

				body.append(card);
			});
		},

		base(body) {
			const def = state.def;
			const validId = isValidId(state.effectName || '');
			const idRow = row('配置 id', validId ? VALID_ID_HINT : INVALID_ID_HINT,
			textControl({
				value: state.effectName,
				onChange: (value) => setEffectName(value),
			}), { warn: !validId });
			const idHint = idRow.el.querySelector('.row-doc');
			if (idHint) idHint.dataset.idHint = '1';
			body.append(idRow.el);
			body.append(row('备注', '只存在本机效果库里，用来区分同一样式的多个效果，不写进定义。', textControl({
				value: state.effectNote || '',
				onChange: (value) => {
					state.effectNote = value;
					const doc = currentDoc();
					if (doc) doc.note = value;
					syncActiveTab();
				},
			})).el);
			body.append(row('时长', '一个周期或整段播放的长度（秒）。循环时按它取模。', numControl({
				value: def.duration, min: 0.05, max: 3600, step: 0.1,
				onChange: (v) => { def.duration = v; },
			})).el);
			body.append(row('循环', '每个周期重新发射一批粒子；轨迹与停止逻辑都按周期回溯。', toggleControl({
				value: def.loop, text: def.loop ? '开' : '关',
				onChange: (v) => { def.loop = v; },
			})).el);
			body.append(row('朝向', 'world 固定世界坐标；view 把局部 +Z 对齐触发时的视线方向。', selectControl({
				value: def.orientation,
				options: [['world', 'world · 世界坐标'], ['view', 'view · 视线方向']],
				onChange: (v) => { def.orientation = v; },
			})).el);
			body.append(row('反向', '按 duration - age 采样；与循环同时启用时先按 duration 取模。', toggleControl({
				value: def.reverse, text: def.reverse ? '开' : '关',
				onChange: (v) => { def.reverse = v; },
			})).el);
			body.append(row('时间缩放', '负值反向播放，绝对值改变速率（-8..8）。', numControl({
				value: def.timeScale, min: -8, max: 8, step: 0.1,
				onChange: (v) => { def.timeScale = v; },
			})).el);
		},

		emission(body) {
			const e = state.def.emission;
			body.append(row('方式', 'burst 同时出生；stream 在窗口内均匀出生；random 随机出生。', segmentedControl({
				value: e.mode,
				options: [['burst', 'burst'], ['stream', 'stream'], ['random', 'random']],
				onChange: (v) => { e.mode = v; },
			})).el);
			body.append(row('粒子数', '单次采样的发射序号数量（1..8192），轨迹和雨丝另计。', numControl({
				value: e.count, min: 1, max: 8192, integer: true, step: 1,
				onChange: (v) => { e.count = v; },
			})).el);
			body.append(row('发射窗口', '出生时间区间 [开始, 结束]（秒）。burst 下仍参与氛围类样式的错峰。', vecControl({
				value: [e.windowStart, e.windowEnd],
				labels: ['始', '末'],
				onChange: (v) => { e.windowStart = v[0]; e.windowEnd = v[1]; },
			})).el);
			body.append(row('出生抖动', '在出生时刻上叠加的 -jitter..+jitter 秒抖动（0..10）。', numControl({
				value: e.jitter, min: 0, max: 10, step: 0.01,
				onChange: (v) => { e.jitter = v; },
			})).el);
			body.append(row('寿命', '单颗粒子的存活时间（秒）。缺省等于 duration。', numControl({
				value: e.lifetime, min: 0.05, max: 3600, step: 0.1,
				onChange: (v) => { e.lifetime = v; },
			})).el);
			body.append(row('寿命抖动', '每颗粒子寿命的随机比例（0..1）。循环时决定回溯几个周期。', numControl({
				value: e.lifetimeJitter, min: 0, max: 1, step: 0.01,
				onChange: (v) => { e.lifetimeJitter = v; },
			})).el);
			const maxLookback = clamp(Math.ceil(e.lifetime * (1 + Math.abs(e.lifetimeJitter)) / state.def.duration), 1, 8);
			body.append(h('div', { class: 'sub-note' },
				h('b', {}, '循环回溯 '), `${maxLookback} 个周期（寿命上界 ÷ 时长，上限 8）。`));
		},

		physics(body) {
			const p = state.def.physics;
			body.append(row('重力', '加速度（块/秒²）。只写一个数字时取 Y 分量。', vecControl({
				value: p.gravity, step: 0.1,
				onChange: (v) => { p.gravity = v; },
			})).el);
			body.append(row('阻尼', '线性阻尼（1/秒）。大于 0 时按解析闭式解积分。', numControl({
				value: p.drag, min: 0, max: 10, step: 0.01,
				onChange: (v) => { p.drag = v; },
			})).el);
			body.append(row('风', '稳定的风场速度（块/秒），与阻尼一起形成终端速度。', vecControl({
				value: p.wind, step: 0.1,
				onChange: (v) => { p.wind = v; },
			})).el);
		},

		appearance(body) {
			const a = state.def.appearance;
			body.append(row('贴图', spriteHint(a.sprite), spriteControl({
				value: a.sprite,
				onChange: (v) => { a.sprite = v; },
			})).el);
			body.append(row('变体选择', '原版定义有多张贴图时：particle 逐粒子、effect 整效共用、cycle 按 tick 轮换。', selectControl({
				value: a.spriteVariation,
				options: [['particle', 'particle · 逐粒子'], ['effect', 'effect · 整效共用'], ['cycle', 'cycle · 轮换']],
				onChange: (v) => { a.spriteVariation = v; },
			})).el);
			if (a.spriteVariation === 'cycle') {
				body.append(row('换图间隔', 'cycle 模式每隔多少 tick 换一张（1..200）。', numControl({
					value: a.spriteCycleTicks, min: 1, max: 200, integer: true, step: 1,
					onChange: (v) => { a.spriteCycleTicks = v; },
				})).el);
			}
			body.append(row('尺寸', '面片边长（块）。可写含 t/d/u/n 的表达式。', numControl({
				value: a.size, min: 0, max: 16, allowExpr: true, step: 0.01,
				onChange: (v) => { a.size = v; },
			})).el);
			body.append(row('尺寸抖动', '逐粒子尺寸的随机比例（0..1）。', numControl({
				value: a.sizeJitter, min: 0, max: 1, step: 0.01,
				onChange: (v) => { a.sizeJitter = v; },
			})).el);
			body.append(row('尺寸曲线', '横轴归一化年龄 u，纵轴尺寸倍率；点击空白加点，右键删点。', curveControl({
				value: flatten(a.sizeByAge, [0, 1, 1, 0]),
				defaultPoints: [0, 1, 1, 0],
				onChange: (v) => { a.sizeByAge = unflatten(v); },
			})).el);
			body.append(row('基色', '与贴图相乘；白色等于直接显示贴图本身的颜色。有渐变时渐变优先。', colorControl({
				value: typeof a.color === 'string' ? a.color : '#FFFFFF',
				onChange: (v) => { a.color = v; },
			})).el);
			body.append(h('div', { style: 'display:flex;gap:6px;margin:-2px 0 6px 102px' }, h('button', {
				class: 'btn btn-mini',
				title: '基色设为白色并关掉按年龄渐变，等于直接显示贴图',
				onclick: () => {
					a.color = '#FFFFFF';
					a.colorByAge = null;
					commit({ structure: true });
					toast('已改为纹理原色：基色 #FFFFFF，按年龄渐变关闭');
				},
			}, '用纹理原色')));
			body.append(row('颜色预览', '左端 u=0、右端 u=1，只画 RGB。发白多半是渐变起点为白色，或叠加混合过亮。', colorRampControl()).el);
			body.append(row('亮度抖动', '逐粒子颜色亮度的随机比例（0..1）。', numControl({
				value: a.colorJitter, min: 0, max: 1, step: 0.01,
				onChange: (v) => { a.colorJitter = v; },
			})).el);
			const useGradient = Array.isArray(a.colorByAge) && a.colorByAge.length >= 2;
			body.append(row('按年龄渐变', '开启后按归一化年龄在多个颜色间插值。', toggleControl({
				value: useGradient, text: useGradient ? '开' : '关',
				onChange: (v) => {
					a.colorByAge = v ? [[0, a.color || '#FFFFFF'], [1, '#FF6B1A']] : null;
					refreshSections();
				},
			})).el);
			if (useGradient) {
				body.append(row('渐变点', '第一个点应从 u=0 开始，最后一个到 u=1。', gradientControl({
					value: a.colorByAge,
					onChange: (v) => { a.colorByAge = v; },
				})).el);
			}
			body.append(row('透明度曲线', '横轴 u，纵轴透明度 0..1；≤0.004 的粒子不写顶点。', curveControl({
				value: flatten(a.alphaByAge, [0, 1, 0.7, 1, 1, 0]),
				defaultPoints: [0, 1, 0.7, 1, 1, 0],
				onChange: (v) => { a.alphaByAge = unflatten(v); },
			})).el);
			body.append(row('混合', 'additive 叠加（自发光）；alpha 半透明（按距离排序）。', segmentedControl({
				value: a.blend,
				options: [['additive', 'additive'], ['alpha', 'alpha']],
				onChange: (v) => { a.blend = v; },
			})).el);
			body.append(row('全亮', '忽略世界光照直接输出原色。', toggleControl({
				value: a.fullbright, text: a.fullbright ? '开' : '关',
				onChange: (v) => { a.fullbright = v; },
			})).el);
			body.append(row('拉伸', '沿速度方向拉长的时长（秒），0 关闭；只对有速度的样式生效。', numControl({
				value: a.stretch, min: 0, max: 10, allowExpr: true, step: 0.01,
				onChange: (v) => { a.stretch = v; },
			})).el);
			body.append(row('自转', '面片绕视线方向的自转（度/秒）。', numControl({
				value: a.spin, allowExpr: true, step: 1,
				onChange: (v) => { a.spin = v; },
			})).el);
		},

		trail(body) {
			const def = state.def;
			const enabled = !!def.trail;
			body.append(row('启用', '写 trail 对象即启用；关闭则整段轨迹不生成。', toggleControl({
				value: enabled, text: enabled ? '开' : '关',
				onChange: (v) => {
					def.trail = v ? {
						mode: 'spawn', interval: 0.08, distance: 0.5, lag: 1, cap: 8, spread: 0.4,
						drift: 0, sizeScale: 0.3, alphaScale: 0.1, color: null,
						life: 0, speed: 1.2, inherit: 0.2, drag: 0.6, gravity: -0.4,
					} : null;
					refreshSections();
				},
			})).el);
			body.append(h('div', { class: 'preset-tags', style: 'margin-top:4px' },
				h('span', { class: 'sub-note', style: 'margin:0' }, '预设'),
				Object.keys(Fx.TRAIL_PRESETS).map((name) => h('span', {
					class: 'preset-tag',
					title: `展开成「${name}」默认参数：跟随原速度 0.1 的随机扩散粒子`,
					onclick: () => {
						const base = Fx.TRAIL_PRESETS[name];
						def.trail = { ...base, distance: 0.5, lag: 1, drift: 0, color: null };
						commit({ structure: true });
						updateOutput();
					},
				}, name))));
			if (!enabled) {
				body.append(h('div', { class: 'sub-note' }, '轨迹关闭。开启后每个源粒子按回溯方式补若干段历史位置。'));
				return;
			}
			const t = def.trail;
			body.append(row('回溯方式', 'time 按固定时间间隔取样；distance 按粒子沿路径走过的距离取点；spawn 每隔 interval 抛出一颗独立子粒子，之后按自己的速度、重力与寿命运行。', segmentedControl({
				value: t.mode,
				options: [['time', 'time · 时间'], ['distance', 'distance · 距离'], ['spawn', 'spawn · 抛射']],
				onChange: (v) => { t.mode = v; refreshSections(); },
			})).el);
			if (t.mode === 'spawn') {
				body.append(row('抛射间隔', '每颗源粒子隔多久抛出一颗子粒子（秒，0.01..10）。', numControl({
					value: t.interval, min: 0.01, max: 10, step: 0.01,
					onChange: (v) => { t.interval = v; },
				})).el);
				body.append(row('子粒子寿命', '抛出的子粒子活多久（秒，0..8）；0 表示 interval × 段数。', numControl({
					value: t.life || 0, min: 0, max: 8, step: 0.01,
					onChange: (v) => { t.life = v; },
				})).el);
				body.append(row('抛出速度', '子粒子沿随机方向的初速度（块/秒，0..32）；0 表示原地留下。', numControl({
					value: t.speed, min: 0, max: 32, step: 0.01,
					onChange: (v) => { t.speed = v; },
				})).el);
				body.append(row('速度抖动', '在抛出速度上叠加的随机幅度（±块/秒，0..8）。', numControl({
					value: t.spread, min: 0, max: 8, step: 0.01,
					onChange: (v) => { t.spread = v; },
				})).el);
				body.append(row('继承速度', '继承源粒子速度的比例（0..1）；0 表示只按抛出速度飞。', numControl({
					value: t.inherit, min: 0, max: 1, step: 0.01,
					onChange: (v) => { t.inherit = v; },
				})).el);
				body.append(row('阻尼', '子粒子速度每秒衰减系数（0..16）。', numControl({
					value: t.drag, min: 0, max: 16, step: 0.01,
					onChange: (v) => { t.drag = v; },
				})).el);
				body.append(row('子粒子重力', '子粒子自身的竖直加速度（块/秒²，-32..32），与物理模块的重力无关。', numControl({
					value: t.gravity, min: -32, max: 32, step: 0.01,
					onChange: (v) => { t.gravity = v; },
				})).el);
			} else if (t.mode === 'time') {
				body.append(row('间隔', '每段的回溯间隔（秒，0.01..10）。', numControl({
					value: t.interval, min: 0.01, max: 10, step: 0.01,
					onChange: (v) => { t.interval = v; },
				})).el);
			} else {
				body.append(row('距离', '每段沿路径的距离（块，0.01..16）。', numControl({
					value: t.distance, min: 0.01, max: 16, step: 0.01,
					onChange: (v) => { t.distance = v; },
				})).el);
				body.append(row('回溯窗口', '最长回溯时间（秒），决定能追上多少段。', numControl({
					value: t.lag, min: 0.01, max: 16, step: 0.01,
					onChange: (v) => { t.lag = v; },
				})).el);
			}
			body.append(row('段数', t.mode === 'spawn'
				? '每颗源粒子同时最多几颗子粒子（1..32），总量另有渲染预算。'
				: '每颗源粒子最多几段（不含源粒子，1..32）。', numControl({
				value: t.cap, min: 1, max: 32, integer: true, step: 1,
				onChange: (v) => { t.cap = v; },
			})).el);
			if (t.mode !== 'spawn') {
				body.append(row('横向偏移', '第 k 段相对源粒子的横向随机偏移半径（块，取 spread·k/cap）。', numControl({
					value: t.spread, min: 0, max: 8, step: 0.01,
					onChange: (v) => { t.spread = v; },
				})).el);
				body.append(row('飘散', '轨迹粒子沿随机方向的飘散速度（块/秒）。0 时沿历史路径跟随；大于 0 时每个间隔只取一次源位置，之后独立存在。', numControl({
					value: t.drift, min: 0, max: 16, step: 0.01,
					onChange: (v) => { t.drift = v; },
				})).el);
			}
			body.append(row(t.mode === 'spawn' ? '末端缩小' : '尺寸倍率', t.mode === 'spawn'
				? '子粒子从出生到消失，尺寸从 1 线性缩到该值（0..1）。'
				: '第 k 段乘 sizeScale^k（0..1）。', numControl({
				value: t.sizeScale, min: 0, max: 1, step: 0.01,
				onChange: (v) => { t.sizeScale = v; },
			})).el);
			body.append(row(t.mode === 'spawn' ? '末端透明' : '透明倍率', t.mode === 'spawn'
				? '子粒子从出生到消失，不透明度从 1 线性降到该值（0..1）。'
				: '第 k 段乘 alphaScale^k（0..1）。', numControl({
				value: t.alphaScale, min: 0, max: 1, step: 0.01,
				onChange: (v) => { t.alphaScale = v; },
			})).el);
			const useColor = typeof t.color === 'string';
			body.append(row('独立颜色', '覆盖轨迹 RGB；alpha 仍按段衰减。', toggleControl({
				value: useColor, text: useColor ? '开' : '关',
				onChange: (v) => { t.color = v ? '#B1DC58' : null; refreshSections(); },
			})).el);
			if (useColor) {
				body.append(row('轨迹颜色', '', colorControl({
					value: t.color,
					onChange: (v) => { t.color = v; },
				})).el);
			}
			if (!t.effect) {
				const doc = t.mode === 'spawn' ? '按轨迹粒子自身年龄取色。' : '从靠近源粒子的第一段向最远一段渐变。';
				body.append(row('颜色渐变', doc, optionalGradientControl(t.colorByAge,
					(v) => { t.colorByAge = v; }, useColor ? t.color : '#FFFFFF')).el);
			}
			body.append(h('div', { class: 'sub-note' },
				h('b', {}, '预算 '), `轨迹段数 × 源粒子数，单特效上限 ${Fx.MAX_TRAIL_PARTICLES} 段。`));
		},

		splash(body) {
			const def = state.def;
			const enabled = !!def.splash;
			body.append(row('启用', '源粒子进入固体方块时在方块顶面生成一簇粒子。', toggleControl({
				value: enabled, text: enabled ? '开' : '关',
				onChange: (v) => {
					def.splash = v ? { color: null, count: 4, size: 0.12, speed: 1.2, life: 0.45 } : null;
					refreshSections();
				},
			})).el);
			if (!enabled) {
				body.append(h('div', { class: 'sub-note' }, '关闭。预览里需要打开「地面」开关才能看到碰撞。'));
				return;
			}
			const s = def.splash;
			const useColor = typeof s.color === 'string';
			body.append(row('落点颜色', '缺省金色 #FFC84D。', toggleControl({
				value: useColor, text: useColor ? '自定义' : '缺省',
				onChange: (v) => { s.color = v ? '#FFC84D' : null; refreshSections(); },
			})).el);
			if (useColor) {
				body.append(row('颜色', '', colorControl({ value: s.color, onChange: (v) => { s.color = v; } })).el);
			}
			body.append(row('颜色渐变', '按溅射粒子自身年龄取色。', optionalGradientControl(s.colorByAge,
				(v) => { s.colorByAge = v; }, useColor ? s.color : '#FFC84D')).el);
			body.append(row('数量', '每次碰撞生成几颗（1..16）。', numControl({
				value: s.count, min: 1, max: 16, integer: true, step: 1,
				onChange: (v) => { s.count = v; },
			})).el);
			body.append(row('尺寸', '单颗溅射面片边长（块，0.01..1）。', numControl({
				value: s.size, min: 0.01, max: 1, step: 0.01,
				onChange: (v) => { s.size = v; },
			})).el);
			body.append(row('初速度', '水平/向上初速度（块/秒，0..8）。', numControl({
				value: s.speed, min: 0, max: 8, step: 0.1,
				onChange: (v) => { s.speed = v; },
			})).el);
			body.append(row('寿命', '溅射粒子寿命（秒，0.05..3）。', numControl({
				value: s.life, min: 0.05, max: 3, step: 0.01,
				onChange: (v) => { s.life = v; },
			})).el);
			body.append(h('div', { class: 'sub-note' }, '预览用 y=0 的水平地面代替方块查询，需打开左上「地面」开关。'));
		},

		visibility(body) {
			const v = state.def.visibility;
			body.append(row('视距', '客户端可见距离（格，8..512），与场景视距取较小值。', numControl({
				value: v.viewDistance, min: 8, max: 512, step: 1,
				onChange: (val) => { v.viewDistance = val; },
			})).el);
			body.append(row('需要场景', '必须位于演唱会场景包围盒内才下发。', toggleControl({
				value: v.requireScene, text: v.requireScene ? '是' : '否',
				onChange: (val) => { v.requireScene = val; },
			})).el);
			body.append(row('包围球外扩', '包围球额外外扩（格，0..64），避免边缘被剔除。', numControl({
				value: v.boundsPadding, min: 0, max: 64, step: 0.5,
				onChange: (val) => { v.boundsPadding = val; },
			})).el);
			const radius = state.bound ? state.bound.radius : 0;
			body.append(h('div', { class: 'sub-note' },
				h('b', {}, '包围球 '), `${fmtNum(radius, 1)} 格（6 个年龄采样取最大距离 + 1）。`));
		},

		params(body) {
			const style = styleOf(state.def);
			const params = state.def.params;
			body.append(h('div', { class: 'sub-note' },
				h('b', {}, style.title), ` · ${style.id.replace('astrorbitsparticle:', '')}`,
				h('br'), '数值可写表达式：t 秒、d 时长、u=t/d、n 粒子数；函数 clamp/mix/smoothstep/fract/sign/step。'));

			for (const spec of style.schema.params) {
				const value = params[spec.name];
				const current = value === undefined || value === null ? defaultOf(spec) : value;
				let control;
				if (spec.kind === 'boolean') {
					control = toggleControl({
						value: !!current, text: current ? '开' : '关',
						onChange: (v) => setParam(spec.name, v),
					});
				} else if (spec.kind === 'vector') {
					control = vecControl({
						value: Array.isArray(current) ? current : spec.default,
						step: 0.1,
						onChange: (v) => setParam(spec.name, v),
					});
					if (style.id === 'astrorbitsparticle:ring_burst' && spec.name === 'planeNormal') {
						const planes = [['水平', [0, 1, 0]], ['竖直 XY', [0, 0, 1]], ['竖直 YZ', [1, 0, 0]]];
						const shortcuts = h('div', { class: 'seg' }, planes.map(([label, normal]) => h('button', {
							onclick: () => { setParam(spec.name, normal); commit({ structure: true }); },
						}, label)));
						control = { el: h('div', {}, shortcuts, control.el) };
					}
				} else if (spec.kind === 'numberList') {
					control = vecControl({
						value: Array.isArray(current) ? current : spec.default,
						step: 0.5,
						onChange: (v) => setParam(spec.name, v),
					});
				} else if (spec.kind === 'stringList') {
					const vals = Array.isArray(current) ? current.slice() : spec.default.slice();
					control = chipsControl({
						options: spec.default,
						value: vals,
						onChange: (v) => setParam(spec.name, v),
					});
				} else if (spec.kind === 'integer') {
					control = numControl({
						value: Number(current), min: spec.min, max: spec.max, integer: true, step: 1,
						onChange: (v) => setParam(spec.name, v),
					});
				} else if (spec.kind === 'gradient') {
					control = optionalGradientControl(current, (v) => setParam(spec.name, v ?? undefined), '#FFFFFF');
				} else if (spec.kind === 'number' && spec.default === null) {
					const enabled = current != null;
					const toggle = toggleControl({ value: enabled, text: enabled ? '指定' : '按初始半径扩张', onChange: (on) => {
						setParam(spec.name, on ? (params.radius0 || 4) : undefined);
						refreshSections();
					} });
					const wrap = h('div', {}, toggle.el);
					if (enabled) wrap.append(numControl({ value: current, min: spec.min, max: spec.max,
						allowExpr: true, step: 0.1, onChange: (v) => setParam(spec.name, v) }).el);
					control = { el: wrap };
				} else if (spec.kind === 'color') {
					const inherit = current === undefined || current === null;
					control = h('div', { style: 'display:flex;flex-direction:column;gap:3px;width:100%' },
						h('label', { class: 'toggle' },
							h('input', {
								type: 'checkbox', checked: inherit ? '' : null,
								onchange: (ev) => {
									setParam(spec.name, ev.target.checked ? undefined : '#FFC84D');
									refreshSections();
								},
							}),
							h('span', {}, '继承外观颜色')),
						inherit ? h('div', { class: 'row-doc' }, '（未设置，使用 appearance.color）')
							: colorControl({ value: current, onChange: (v) => setParam(spec.name, v) }).el);
					control = { el: control };
				} else {
					control = numControl({
						value: typeof current === 'number' ? current : Number(current) || 0,
						min: spec.min, max: spec.max, allowExpr: true, step: stepFor(spec.min, spec.max, 0.1),
						onChange: (v) => setParam(spec.name, v),
					});
				}
				const doc = spec.doc + (spec.range ? `（${spec.range}）` : '');
				body.append(row(spec.name, doc, control).el);
			}
		},
	};

	function defaultOf(spec) {
		if (spec.kind === 'vector' || spec.kind === 'numberList' || spec.kind === 'stringList') return spec.default.slice();
		if (spec.kind === 'color') return undefined;
		return spec.default;
	}

	function setParam(name, value) {
		if (value === undefined) delete state.def.params[name];
		else state.def.params[name] = value;
	}

	function flatten(points, fallback) {
		if (!Array.isArray(points)) return fallback.slice();
		const out = [];
		for (const pair of points) {
			if (Array.isArray(pair) && pair.length >= 2) out.push(Number(pair[0]), Number(pair[1]));
		}
		return out.length >= 4 ? out : fallback.slice();
	}

	function unflatten(flat) {
		const out = [];
		for (let i = 0; i < flat.length; i += 2) {
			out.push([Math.round(flat[i] * 1000) / 1000, Math.round(flat[i + 1] * 1000) / 1000]);
		}
		return out;
	}

	// ───────────────────────── 顶部/状态刷新 ─────────────────────────
	function updateChrome() {
		const style = styleOf(state.def);
		$('#chipStyle').textContent = style.id.replace('astrorbitsparticle:', '');
		$('#chipCount').textContent = `${state.def.emission.count} 粒子`;
		$('#stageName').textContent = style.title;
		$('#stageId').textContent = style.id;

		for (const card of document.querySelectorAll('.style-card')) {
			card.classList.toggle('on', card.dataset.style === style.id);
		}
		updateNotes();
		updateModuleList();
		updateTransport();

		const dot = $('#diagDot');
		dot.hidden = !(state.problems.length > 0);
	}

	function updateTransport() {
		const range = $('#timeRange');
		const duration = state.def.duration;
		range.max = String(duration);
		range.value = String(clamp(state.age, 0, duration));
		$('#btnPlay').innerHTML = '';
		$('#btnPlay').append(icon(state.playing ? 'i-pause' : 'i-play'));
		updateTransportLabel();
	}

	function updateTransportLabel() {
		const range = $('#timeRange');
		const duration = state.def.duration;
		const value = clamp(state.age, 0, duration);
		if (!state.scrubbing) range.value = String(value);
		const fill = duration > 0 ? (value / duration) * 100 : 0;
		range.style.setProperty('--fill', fill.toFixed(1) + '%');
		$('#timeLabel').textContent = `${value.toFixed(2)} / ${duration.toFixed(2)} s`;
		const hint = $('#timeScaleHint');
		const bits = [];
		if (state.def.loop) bits.push('loop');
		if (state.def.reverse) bits.push('reverse');
		if (state.def.timeScale !== 1) bits.push('timeScale ' + state.def.timeScale);
		if (state.playback && state.playback.stopped) bits.push('已停止发射');
		hint.textContent = bits.join(' · ');
	}

	function updateModuleList() {
		const list = $('#moduleList');
		list.innerHTML = '';
		for (const spec of SECTIONS) {
			const entry = sectionNodes.get(spec.id);
			list.append(h('li', {
				onclick: () => {
					state.open[spec.id] = true;
					if (entry) {
						entry.node.classList.add('open');
						entry.node.scrollIntoView({ behavior: 'smooth', block: 'start' });
						entry.node.classList.remove('flash');
						void entry.node.offsetWidth;
						entry.node.classList.add('flash');
					}
				},
			}, icon(spec.icon), h('span', {}, spec.title), h('em', {}, entry && entry.spec.note ? entry.spec.note() : '')));
		}
	}

	// ───────────────────────── 输出区 ─────────────────────────
	/** 当前标签的根定义；编辑嵌套定义时 state.def 指向其中一层。 */
	function activeRoot() {
		return state.rootDef || state.def;
	}

	function currentJson() {
		return Fx.definitionToJson(activeRoot());
	}

	function definitionText() {
		return JSON.stringify(currentJson(), null, 2);
	}

	/** 进入某条内联子效果，之后所有面板与预览都针对它。 */
	function enterNested(index) {
		const entry = state.def.subEffects[index];
		if (!entry || !entry.effect) return;
		state.defPath.push({ parent: state.def, index });
		state.def = entry.effect;
		state.age = 0;
		state.playing = true;
		state.dirty = true;
		rebuildInspector();
		updateChrome();
		ensureBound();
		frameEffect();
		renderTabs();
	}

	/** 退出嵌套定义；[depth] 为要保留的层数。 */
	function exitNested(depth) {
		const target = depth || 0;
		if (state.defPath.length <= target) return;
		while (state.defPath.length > target) {
			const frame = state.defPath.pop();
			state.def = frame.parent;
		}
		state.age = 0;
		state.playing = true;
		state.dirty = true;
		rebuildInspector();
		updateChrome();
		ensureBound();
		frameEffect();
		renderTabs();
	}

	function highlightJson(text) {
		const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
		return escaped.replace(/("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g,
			(match, str, colon, num, lit) => {
				if (str && colon) return `<span class="k">${str}</span>${colon}`;
				if (str) return `<span class="s">${str}</span>`;
				if (num) return `<span class="n">${num}</span>`;
				if (lit) return `<span class="n">${lit}</span>`;
				return match;
			});
	}

	function updateOutput() {
		const body = $('#outputBody');
		if (state.outputTab === 'json') {
			body.innerHTML = highlightJson(definitionText());
			return;
		}
		if (state.outputTab === 'command') {
			body.textContent = commandText();
			return;
		}
		body.textContent = diagnosticText();
	}

	const VALID_ID_HINT = '保存时保留完整 id。带命名空间或目录的定义可通过数据包加载。';
	const INVALID_ID_HINT = '请使用小写字母、数字、下划线、点或连字符。有目录时请带命名空间，如 show:stage/rain。';

	function isValidId(value) {
		if (!/^(?:[a-z0-9_.-]+:)?[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/.test(value || '')) return false;
		const [namespace, path] = value.split(':');
		if (path === undefined) return !namespace.includes('/') && namespace !== '.' && namespace !== '..';
		return namespace !== '.' && namespace !== '..' && path.split('/').every((part) => part !== '.' && part !== '..');
	}

	/** 改配置 id：同步工具栏输入、当前标签与效果库关联。 */
	function setEffectName(value) {
		state.effectName = value;
		const doc = currentDoc();
		if (doc) {
			doc.id = value;
			doc.libraryId = null;
			doc.dirty = true;
		}
		const input = $('#effectName');
		if (input.value !== value) input.value = value;
		updateIdHint();
		syncActiveTab();
		if (state.outputTab === 'command') updateOutput();
	}

	function updateIdHint() {
		const hint = document.querySelector('.section[data-section="base"] .row-doc[data-id-hint]');
		if (!hint) return;
		const valid = isValidId(state.effectName || '');
		hint.textContent = valid ? VALID_ID_HINT : INVALID_ID_HINT;
		hint.classList.toggle('warn', !valid);
	}

	function commandText() {
		return '/astrorticle effect play ' + JSON.stringify(Fx.minimalDefinition(activeRoot()));
	}

	/** 自动检查常见“什么都没显示”的原因，结果进诊断页与反馈快照。 */
	function selfCheck() {
		const def = state.def;
		const issues = [];
		if (def.timeScale === 0) issues.push('时间缩放是 0，画面不会推进。');
		if (def.splash && def.appearance.stretch > 0.01) {
			issues.push('溅射粒子沿用外观的「拉伸」，每颗会被画成几段面片，看起来像凭空多出几颗粒子；把拉伸设成 0 可避免。');
		}
		if (def.loop) {
			const start = def.emission.windowStart || 0;
			const end = def.emission.windowEnd || def.duration;
			if (start > 0.01 || end < def.duration - 0.01) {
				issues.push(`循环定义的发声窗口只覆盖 ${fmtNum(start, 2)}–${fmtNum(end, 2)}s（时长 ${fmtNum(def.duration, 2)}s），每圈末尾会停发一段，看起来像闪断。`);
			}
		}
		const playback = state.playback;
		if (playback) {
			const buffer = playback.sample(state.age, false);
			if (buffer.count === 0) {
				issues.push('当前帧没有存活粒子：检查发射窗口、粒子寿命、时长与 alpha 曲线。');
			}
			let broken = 0;
			for (let i = 0; i < buffer.count; i++) {
				if (!Number.isFinite(buffer.x[i]) || !Number.isFinite(buffer.y[i]) || !Number.isFinite(buffer.z[i])) broken++;
			}
			if (broken > 0) {
				issues.push(`${broken} 颗粒子的位置不是有限值（NaN / Infinity）：检查表达式，例如除零、负数开方。`);
			}
			if (playback.budgetParticles > 20000) {
				issues.push(`计入预算的粒子数 ${playback.budgetParticles} 超过全局上限 20000（轨迹不计入），游戏里会被降级抽稀。`);
			}
			const trailSpan = playback.sourceMaxParticles * playback.trailCap;
			if (def.trail && trailSpan > Fx.MAX_TRAIL_PARTICLES) {
				issues.push(`轨迹段数 ${trailSpan} 超过单特效 ${Fx.MAX_TRAIL_PARTICLES}，多出的段不绘制。`);
			}
		}
		if (SPRITE_ENTRIES.size > 0 && !SPRITE_ENTRIES.get(def.appearance.sprite)) {
			issues.push(`贴图 ${def.appearance.sprite} 不在清单里，预览用程序化形状，游戏里取不到会退化成空白。`);
		}
		for (const entry of def.subEffects || []) {
			if (entry.effect) continue;
			if (!entry.id) issues.push('有一条子效果还没选目标。');
			else if (!libraryTarget(entry.id)) issues.push(`子效果 ${entry.id} 不在本地库，请确认游戏已加载该定义。`);
		}
		return issues;
	}

	function diagnosticText() {
		const lines = [];
		const style = styleOf(state.def);
		lines.push(`样式        ${style.title}（${style.id}）`);
		lines.push(`粒子数      ${state.def.emission.count}`);
		if (state.bound && state.playback) {
			const playback = state.playback;
			lines.push(`计入预算    ${playback.budgetParticles}（源 ${playback.sourceMaxParticles} + 溅射 ${state.bound.splash ? 512 : 0}）`);
			if (playback.trailMaxParticles > 0) {
				lines.push(`轨迹段数    ${playback.trailMaxParticles}（只影响绘制，不计入粒子预算，全局另有 maxVisibleTrailParticles）`);
			}
			lines.push(`包围球      ${fmtNum(state.bound.radius, 2)} 格`);
			const lifespan = state.def.emission.lifetime * (1 + Math.abs(state.def.emission.lifetimeJitter));
			lines.push(`回溯周期    ${clamp(Math.ceil(lifespan / state.def.duration), 1, 8)}`);
		}
		lines.push(`种子        ${state.seed}`);
		if (state.def.subEffects.length) {
			for (const entry of state.def.subEffects) {
				if (entry.effect) {
					const style = St.styleById(entry.effect.style);
					lines.push(`子效果      ${entry.trigger} → 内联 ${entry.effect.style}（${style ? style.title : '未知样式'}）`);
					continue;
				}
				const known = libraryTarget(entry.id);
				const target = entry.id ? `${entry.id}${known ? '（库中已有）' : '（库中没有）'}` : '未设置';
				lines.push(`子效果      ${entry.trigger} → ${target}`);
			}
		}
		const command = commandText();
		lines.push(`内联命令    ${command.length} 字符${command.length > 256 ? '（超过聊天框 256，用命令方块或函数）' : '（可直接粘进聊天框）'}`);
		if (state.useGround) lines.push(`地面        y = ${state.groundY}（splash 检测面）`);
		const entry = SPRITE_ENTRIES.get(state.def.appearance.sprite);
		lines.push(`贴图        ${state.def.appearance.sprite} · ${entry && entry.files.length
			? entry.files.length + ' 张（' + entry.source + '）'
			: '程序化形状'}`);
		lines.push('');
		if (state.problems.length) {
			lines.push('参数问题（模组会拒绝该定义）：');
			for (const problem of state.problems) lines.push('  · ' + problem);
		} else {
			lines.push('参数问题    无');
		}
		const issues = selfCheck();
		lines.push('');
		if (issues.length) {
			lines.push('自检：');
			for (const issue of issues) lines.push('  · ' + issue);
		} else {
			lines.push('自检        未发现常见问题');
		}
		return lines.join('\n');
	}

	function hasJsonChanges(doc) {
		return !!doc?.jsonDraft && doc.jsonDraft.text !== doc.jsonDraft.base;
	}

	function syncJsonEditor() {
		const draft = currentDoc()?.jsonDraft;
		const editing = state.outputTab === 'json' && !!draft;
		document.querySelector('.stage').classList.toggle('raw-open', editing);
		$('#jsonEditor').hidden = !editing;
		$('#outputBody').hidden = editing;
		$('#btnEditJson').hidden = editing;
		if (editing) $('#jsonText').value = draft.text;
	}

	function enterJsonEdit() {
		const doc = currentDoc();
		if (!doc.jsonDraft) {
			const base = definitionText();
			doc.jsonDraft = { base, text: base };
		}
		setOutputTab('json');
		const textarea = $('#jsonText');
		textarea.focus();
	}

	function discardJsonDraft() {
		delete currentDoc().jsonDraft;
		syncJsonEditor();
		updateOutput();
		syncActiveTab();
	}

	function applyJsonEdit() {
		const doc = currentDoc();
		const draft = doc.jsonDraft;
		if (!draft) return;
		draft.text = $('#jsonText').value;
		if (!hasJsonChanges(doc)) { discardJsonDraft(); return; }
		let def;
		try {
			def = normalizeDef(Fx.parseDefinition(draft.text));
		} catch (err) {
			toast('JSON 解析失败：' + err.message, true);
			return;
		}
		if (draft.base !== definitionText() && !window.confirm('打开草稿后，表单中的定义已修改。用草稿替换当前定义？')) return;
		doc.def = def;
		doc.dirty = true;
		delete doc.jsonDraft;
		loadDoc(doc);
		toast('已应用 JSON');
	}

	function setOutputTab(tab) {
		state.outputTab = tab;
		syncJsonEditor();
		for (const button of document.querySelectorAll('#outputTabs button')) {
			button.classList.toggle('on', button.dataset.tab === tab);
		}
		updateOutput();
	}

	function downloadFile(filename, text, mime) {
		const blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const anchor = h('a', { href: url, download: filename });
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
		setTimeout(() => URL.revokeObjectURL(url), 4000);
		toast('已下载 ' + filename);
	}

	function downloadActive() {
		const id = state.effectName;
		if (!isValidId(id)) { toast('请先填写有效的配置 id', true); return; }
		const name = id.split(/[:/]/).pop();
		if (state.outputTab === 'command') {
			downloadFile('play_' + name + '.mcfunction', commandText().slice(1) + '\n', 'text/plain');
		} else if (state.outputTab === 'diag') {
			downloadFile(name + '-diag.txt', $('#outputBody').textContent, 'text/plain');
		} else {
			if (hasJsonChanges(currentDoc())) { toast('请先应用或丢弃 JSON 草稿', true); return; }
			downloadFile(name + '.json', definitionText(), 'application/json');
		}
	}

	// ───────────────────────── 模板与说明 ─────────────────────────
	function openModal(title, bodyNodes, footNodes) {
		$('#modalTitle').textContent = title;
		const body = $('#modalBody');
		body.innerHTML = '';
		for (const node of bodyNodes) body.append(node);
		const foot = $('#modalFoot');
		foot.innerHTML = '';
		for (const node of footNodes || []) foot.append(node);
		$('#modal').hidden = false;
	}

	function closeModal() {
		$('#modal').hidden = true;
	}

	function showTemplates() {
		const nodes = [];
		for (const [title, list] of Presets.GROUPS) {
			nodes.push(h('h4', { style: 'margin:10px 0 6px;font-size:13px' }, title));
			nodes.push(h('div', { class: 'grid2' }, list.map((preset) => h('button', {
				class: 'tpl-card',
				onclick: () => { applyPreset(preset); closeModal(); },
			}, icon('s-' + preset.icon), h('b', {}, preset.name), h('small', {}, preset.desc),
				h('em', {}, preset.style), presetTagRow(preset)))));
		}
		openModal('模板库', nodes, [
			h('span', { class: 'hint' }, '模板在新标签页里打开，当前标签不受影响。'),
			h('button', { class: 'btn', onclick: closeModal }, '关闭'),
		]);
	}

	function buildReport(description) {
		const style = styleOf(state.def);
		const sprite = state.def.appearance.sprite;
		const entry = SPRITE_ENTRIES.get(sprite);
		const lines = [
			'# AstrorbitsParticle 编辑器反馈',
			`时间        ${new Date().toISOString()}`,
			`页面        ${location.href}`,
			'',
			'## 描述',
			(description || '').trim() || '（没有填写）',
			'',
			'## 当前状态',
			`样式        ${style.title}（${style.id}）`,
			`id          ${state.effectName}${state.effectNote ? '（' + state.effectNote + '）' : ''}`,
			`标签页      ${state.docs.length} 个，当前第 ${state.activeDoc + 1} 个`,
			`种子        ${state.seed}`,
			`时间        播放 ${state.playing ? '中' : '暂停'}，age ${state.age.toFixed(2)} / ${state.def.duration}`,
			`预览        贴图模式 ${state.spriteMode}，原色 ${state.trueColor}，地面 ${state.useGround ? state.groundY : '关'}，网格 ${state.showGrid}`,
			`相机        yaw ${state.camera.yaw.toFixed(0)} pitch ${state.camera.pitch.toFixed(0)} dist ${state.camera.dist.toFixed(1)}`,
			`贴图        ${sprite}${entry && entry.files.length ? `（${entry.files[0]}，${entry.source}）` : '（无贴图，用程序化形状）'}`,
			`清单        ${SPRITE_ENTRIES.size} 个 id，图片 ${imageCache.size} 张`,
			`效果库      ${state.library.length} 个：${state.library.map((e) => e.id).join(', ') || '空'}`,
			`参数问题    ${state.problems.length ? state.problems.join('; ') : '无'}`,
			state.def.subEffects.length
				? `子效果      ${state.def.subEffects.map((entry) => `${entry.trigger} → ${entry.effect ? '内联 ' + entry.effect.style : entry.id}`).join('；')}`
				: '子效果      关闭',
			`自检        ${selfCheck().join('；') || '未发现常见问题'}`,
			'',
			'## 环境',
			`视口        ${window.innerWidth}×${window.innerHeight}，DPR ${window.devicePixelRatio}`,
			`UA          ${navigator.userAgent}`,
			'',
			'## 定义',
			JSON.stringify(currentJson(), null, 2),
			'',
			'## 控制台（最近 40 条）',
			[...(window.__AP_ERRORS || []).map((text) => 'error ' + text), ...consoleLog].slice(-40).join('\n') || '（空）',
		];
		return lines.join('\n');
	}

	function showFeedback() {
		const area = h('textarea', { spellcheck: 'false', style: 'height:110px' });
		area.placeholder = '在哪个页面、做了什么操作、期望看到什么、实际看到什么。\n例如：点「保存」后左侧没有出现条目；切到碰撞触发后目标下拉是空的。';
		const pre = h('pre', { class: 'report-pre' }, '（快照会随「复制反馈」一起带上）');
		area.addEventListener('input', () => { pre.textContent = buildReport(area.value); });

		const copyButton = h('button', {
			class: 'btn btn-primary',
			onclick: async () => {
				const text = buildReport(area.value);
				try {
					await navigator.clipboard.writeText(text);
					toast('已复制整份反馈，直接粘给我就行');
				} catch (err) {
					const temp = h('textarea', { style: 'position:fixed;left:-9999px' });
					temp.value = text;
					document.body.append(temp);
					temp.select();
					document.execCommand('copy');
					temp.remove();
					toast('已复制整份反馈');
				}
			},
		}, '复制反馈');
		const downloadButton = h('button', {
			class: 'btn',
			onclick: () => downloadFile('astrorbitsparticle-feedback.txt', buildReport(area.value), 'text/plain'),
		}, '下载 .txt');

		openModal('反馈 / 报告问题', [
			h('div', { class: 'report-hint' },
				'填一句你在做什么、看到了什么就行，其余信息会在复制时自动带上：当前定义、预览状态、贴图来源、效果库、最近的控制台输出和环境。'),
			area,
			pre,
		], [h('button', { class: 'btn', onclick: closeModal }, '关闭'), downloadButton, copyButton]);
		pre.textContent = buildReport('');
	}

	function showHelp() {
		const doc = h('div', { class: 'doc', html: `
			<h4>这个预览是什么</h4>
			<p>把模组的客户端采样代码逐条移植成 JS：同一套 splitmix64 哈希、10 条随机流、9 个运动核、
			LUT 烘焙与轨迹/溅射逻辑，逐帧在 Canvas 2D 上画出来。参数、默认值、夹取范围与
			<code>effects/*.json</code> 完全一致，右下输出区就是可以直接存盘的 JSON。</p>
			<p>9 个测试预设与仓库 <code>golden/*.txt</code> 逐值比对：粒子数与 ARGB 完全一致，
			位置/尺寸偏差 ≤ 1e-5 格（float32 与 JS double 的末位舍入）。</p>

			<h4>快捷键</h4>
			<table>
				<tr><th>按键</th><th>作用</th></tr>
				<tr><td><span class="kbd">空格</span></td><td>播放 / 暂停</td></tr>
				<tr><td><span class="kbd">R</span></td><td>回到起点</td></tr>
				<tr><td><span class="kbd">←</span> <span class="kbd">→</span></td><td>逐帧后退 / 前进（1/60 秒）</td></tr>
				<tr><td><span class="kbd">1</span>…<span class="kbd">9</span></td><td>切换样式</td></tr>
				<tr><td><span class="kbd">G</span></td><td>网格开关</td></tr>
			</table>

			<h4>视图操作</h4>
			<ul>
				<li>左键拖拽旋转，右键或 Shift 拖拽平移，滚轮以观察中心缩放，双击把观察中心对到光标处的粒子上</li>
				<li>「地面」开关在 y=0 放一块固体平面，只有打开后 splash 才会检测落点</li>
				<li>「全亮」关闭时预览不会模拟世界光照，颜色仍按原色显示</li>
			</ul>

			<h4>数值与表达式</h4>
			<p>样式参数与外观的 size / stretch / spin 都可以写表达式，变量
			<code>t</code> 秒、<code>d</code> 时长、<code>u=t/d</code>、<code>n</code> 粒子数；
			可用 exp4j 内置函数与模组追加的
			<code>clamp</code> <code>mix</code> <code>smoothstep</code> <code>fract</code>
			<code>sign</code> <code>step</code>。</p>

			<h4>已知差异</h4>
			<ul>
				<li>贴图：无法读取客户端图集，按 sprite 名映射成 6 种程序化形状（glow / star / spark / drop / rod / square）。</li>
				<li>世界光照、Iris 管线、Sodium 精灵活动不参与预览。</li>
				<li>溅射用水平地面代替逐方块查询；方块碰撞按每帧检测而不是 20 tick。</li>
				<li>渲染步长固定按 9000 个粒子封顶，模组里按距离与帧预算动态降级。</li>
			</ul>

			<h4>数值范围</h4>
			<p>输入超出声明范围会被夹到边界，与 Binder 的行为一致；未知参数会出现在「诊断」页，
			模组收到这种定义会拒绝并记日志。</p>
		` });
		openModal('说明', [doc], [h('button', { class: 'btn', onclick: closeModal }, '关闭')]);
	}

	function notify(text) { toast(text); }

	// ───────────────────────── 交互装配 ─────────────────────────
	function buildStyleGrid() {
		const grid = $('#styleGrid');
		grid.innerHTML = '';
		St.STYLES.forEach((style, index) => {
			const card = h('button', {
				class: 'style-card' + (style.id === state.def.style ? ' on' : ''),
				'data-style': style.id,
				title: `${style.title}（${index + 1}）`,
				onclick: () => selectStyle(style.id),
			}, icon('s-' + style.icon), h('span', {}, style.title));
			grid.append(card);
		});
	}

	function selectStyle(id) {
		if (state.def.style === id) return;
		const style = St.styleById(id);
		if (!style) return;
		state.def.style = id;
		state.def.params = St.defaultParams(style);
		state.age = 0;
		state.dirty = true;
		rebuildInspector();
		updateChrome();
		state.dirty = true;
		ensureBound();
		frameEffect();
		renderTabs();
	}

	/** 模板自带的附加配置，显示成卡片上的小标签，点一下跳到对应分区。 */
	function presetTags(preset) {
		let def = null;
		try {
			def = Fx.parseDefinition(preset.json);
		} catch (err) {
			return [];
		}
		const tags = [];
		const links = def.subEffects || [];
		for (const entry of links.slice(0, 3)) {
			if (entry.effect) {
				const style = St.styleById(entry.effect.style);
				tags.push({ text: `子效果 ${entry.trigger}→内联·${style ? style.title : entry.effect.style}`, section: 'sub' });
				continue;
			}
			const short = String(entry.id).replace(/^astrorbitsparticle:/, '');
			tags.push({ text: `子效果 ${entry.trigger}→${short}`, section: 'sub', title: entry.id });
		}
		if (links.length > 3) tags.push({ text: `子效果 共 ${links.length} 条`, section: 'sub' });
		if (def.trail) {
			const mode = def.trail.mode === 'spawn' ? 'spawn·抛射' : def.trail.mode;
			tags.push({ text: `轨迹 ${mode} ×${def.trail.cap}`, section: 'trail' });
		}
		if (def.splash) tags.push({ text: `溅射 ${def.splash.count}`, section: 'splash' });
		if (def.loop) tags.push({ text: '循环', section: 'base' });
		return tags;
	}

	function presetTagRow(preset, isActive) {
		const tags = presetTags(preset);
		if (!tags.length) return null;
		return h('div', { class: 'preset-tags' }, tags.map((tag) => h('span', {
			class: 'preset-tag' + (isActive ? '' : ''),
			title: tag.title || `载入该模板并跳到「${tag.section === 'sub' ? '子效果' : tag.section === 'trail' ? '轨迹' : tag.section === 'splash' ? '溅射' : '基础'}」`,
			onclick: (event) => {
				event.stopPropagation();
				applyPreset(preset);
				openSection(tag.section);
			},
		}, tag.text)));
	}

	/** 展开指定分区并滚动到可见位置。 */
	function openSection(id) {
		const section = document.querySelector(`.section[data-section="${id}"]`);
		if (!section) return;
		if (!section.classList.contains('open')) {
			const head = section.querySelector('.section-head');
			if (head) head.click();
		}
		section.scrollIntoView({ block: 'center' });
	}

	function buildPresetList() {
		const list = $('#presetList');
		list.innerHTML = '';
		for (const [title, presets] of Presets.GROUPS) {
			list.append(h('h3', { class: 'preset-group' }, title));
			for (const preset of presets) {
				list.append(h('button', {
					class: 'preset-card',
					onclick: () => applyPreset(preset),
					title: preset.desc,
				}, icon('s-' + preset.icon), h('b', {}, preset.name), h('small', {}, preset.desc), presetTagRow(preset)));
			}
		}
		$('#presetCount').textContent = Presets.PRESETS.length + ' 个';
	}

	function bindRange(input, apply) {
		input.addEventListener('pointerdown', () => { state.scrubbing = true; });
		input.addEventListener('input', () => {
			apply(Number(input.value));
			state.playing = false;
			updateTransport();
		});
		input.addEventListener('change', () => { state.scrubbing = false; });
	}

	function setupEvents() {
		// 播放控制
		$('#btnPlay').addEventListener('click', () => {
			state.playing = !state.playing;
			if (state.playing && state.age >= state.def.duration && !state.def.loop) restart();
			updateTransport();
		});
		$('#btnReset').addEventListener('click', restart);
		$('#btnFit').addEventListener('click', frameEffect);
		$('#chkPreviewLoop').addEventListener('change', (event) => { state.previewLoop = event.target.checked; });

		bindRange($('#timeRange'), (value) => {
			state.age = value;
			if (state.playback) {
				state.playback.stopped = false;
				state.playback.resetSplash();
				if (!state.def.loop && value >= state.def.duration) state.playback.stop(state.def.duration);
			}
		});

		for (const btn of document.querySelectorAll('#speedSel button')) {
			btn.addEventListener('click', () => {
				state.speed = Number(btn.dataset.speed);
				for (const other of document.querySelectorAll('#speedSel button')) other.classList.toggle('on', other === btn);
			});
		}

		for (const btn of document.querySelectorAll('#camPresets button')) {
			btn.addEventListener('click', () => {
				const preset = btn.dataset.cam;
				for (const other of document.querySelectorAll('#camPresets button')) other.classList.toggle('on', other === btn);
				if (preset === 'front') { state.camera.yaw = 0; state.camera.pitch = 8; state.camera.dist = 22; }
				if (preset === 'side') { state.camera.yaw = 90; state.camera.pitch = 12; state.camera.dist = 22; }
				if (preset === 'top') { state.camera.yaw = 0; state.camera.pitch = 78; state.camera.dist = 26; }
				if (preset === 'free') { state.camera.yaw = 34; state.camera.pitch = 15; state.camera.dist = 22; }
			});
		}

		$('#chkGrid').addEventListener('change', (event) => { state.showGrid = event.target.checked; });
		$('#btnTrueColor').addEventListener('click', () => {
			state.trueColor = !state.trueColor;
			$('#btnTrueColor').classList.toggle('on', state.trueColor);
			toast(state.trueColor ? '原色预览：强制普通混合，不改定义' : '恢复定义里的混合方式');
		});
		for (const button of document.querySelectorAll('#spriteMode button')) {
			button.addEventListener('click', () => {
				state.spriteMode = button.dataset.mode;
				for (const other of document.querySelectorAll('#spriteMode button')) other.classList.toggle('on', other === button);
			});
		}
		$('#chkGround').addEventListener('change', (event) => {
			enableGround(event.target.checked);
			updateOutput();
		});

		// 种子
		const seedInput = $('#seedInput');
		seedInput.addEventListener('change', () => {
			state.seed = seedInput.value.trim() || '12345';
			rebuildPlayback();
			updateOutput();
		});

		// 输出区
		for (const btn of document.querySelectorAll('#outputTabs button')) {
			btn.addEventListener('click', () => setOutputTab(btn.dataset.tab));
		}
		$('#btnDownload').addEventListener('click', downloadActive);
		$('#btnEditJson').addEventListener('click', enterJsonEdit);
		$('#btnJsonApply').addEventListener('click', applyJsonEdit);
		$('#btnJsonRevert').addEventListener('click', discardJsonDraft);
		$('#jsonText').addEventListener('input', (event) => {
			currentDoc().jsonDraft.text = event.target.value;
			syncActiveTab();
		});

		$('#effectName').addEventListener('input', (event) => setEffectName(event.target.value));

		$('#btnCopy').addEventListener('click', async () => {
			let text;
			if (state.outputTab === 'json') text = currentDoc()?.jsonDraft?.text ?? definitionText();
			else text = $('#outputBody').textContent;
			const note = state.outputTab === 'command'
				? (text.length > 256
					? `已复制命令（${text.length} 字符，超过聊天框 256 上限，请用命令方块或函数执行）`
					: `已复制命令（${text.length} 字符）`)
				: '已复制到剪贴板';
			try {
				await navigator.clipboard.writeText(text);
				toast(note);
			} catch (err) {
				const area = document.createElement('textarea');
				area.value = text;
				document.body.append(area);
				area.select();
				try { document.execCommand('copy'); toast(note); }
				catch (e) { toast('复制失败，请手动选择文本', true); }
				area.remove();
			}
		});

		$('#btnSave').addEventListener('click', saveCurrentToLibrary);
		$('#btnNewEffect').addEventListener('click', newEffect);
		$('#btnLibraryExport').addEventListener('click', exportLibrary);
		$('#btnLibraryImport').addEventListener('click', () => $('#libraryFile').click());
		$('#libraryFile').addEventListener('change', (event) => {
			const file = event.target.files && event.target.files[0];
			if (file) importLibraryFile(file);
			event.target.value = '';
		});
		$('#btnTemplates').addEventListener('click', showTemplates);
		$('#btnHelp').addEventListener('click', showHelp);
		$('#btnFeedback').addEventListener('click', showFeedback);
		$('#modalClose').addEventListener('click', closeModal);
		$('#modal').addEventListener('click', (event) => { if (event.target.id === 'modal') closeModal(); });

		// 画布交互：轨道相机
		let dragging = null;
		canvas.addEventListener('pointerdown', (event) => {
			try { canvas.setPointerCapture(event.pointerId); } catch (err) { /* 合成事件没有真实指针 */ }
			canvas.classList.add('dragging');
			dragging = {
				x: event.clientX,
				y: event.clientY,
				mode: event.button === 0 && !event.shiftKey ? 'rotate' : 'pan',
			};
			event.preventDefault();
		});

		canvas.addEventListener('pointermove', (event) => {
			if (!dragging) return;
			const dx = event.clientX - dragging.x;
			const dy = event.clientY - dragging.y;
			dragging.x = event.clientX;
			dragging.y = event.clientY;
			if (dragging.mode === 'rotate') {
				state.camera.yaw -= dx * 0.35;
				state.camera.pitch = clamp(state.camera.pitch + dy * 0.3, -88, 88);
				for (const other of document.querySelectorAll('#camPresets button')) other.classList.remove('on');
			} else {
				cameraPan(dx, dy);
			}
		});

		canvas.addEventListener('pointerup', (event) => {
			dragging = null;
			canvas.classList.remove('dragging');
			if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
		});
		canvas.addEventListener('pointercancel', () => { dragging = null; canvas.classList.remove('dragging'); });
		canvas.addEventListener('contextmenu', (event) => event.preventDefault());
		canvas.addEventListener('dblclick', (event) => { event.preventDefault(); focusAt(event); });
		canvas.addEventListener('wheel', (event) => {
			event.preventDefault();
			zoomAt(event);
		}, { passive: false });

		// 键盘
		window.addEventListener('keydown', (event) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
				event.preventDefault();
				saveCurrentToLibrary();
				return;
			}
			const target = event.target;
			if (target && target.matches && target.matches('input, textarea, select')) return;
			if (event.key === ' ') {
				event.preventDefault();
				$('#btnPlay').click();
			} else if (event.key === 'r' || event.key === 'R') {
				restart();
			} else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
				event.preventDefault();
				const step = event.key === 'ArrowRight' ? 1 / 60 : -1 / 60;
				state.age = clamp(state.age + step, 0, state.def.duration);
				state.playing = false;
				updateTransport();
			} else if (event.key === 'g' || event.key === 'G') {
				state.showGrid = !state.showGrid;
				$('#chkGrid').checked = state.showGrid;
			} else if ((event.ctrlKey || event.metaKey) && event.altKey && (event.key === 'n' || event.key === 'N')) {
				event.preventDefault();
				newEffect();
			} else if (event.key === 'f' || event.key === 'F') {
				frameEffect();
			} else if (event.altKey && /^[1-9]$/.test(event.key)) {
				event.preventDefault();
				activateDoc(Number(event.key) - 1);
			} else if (/^[1-9]$/.test(event.key)) {
				const style = St.STYLES[Number(event.key) - 1];
				if (style) selectStyle(style.id);
			}
		});

		window.addEventListener('resize', () => {
			resize();
			for (const renderCurve of curveRenderers) renderCurve();
		});
	}

	// ───────────────────────── 启动 ─────────────────────────
	/** 支持 ?preset=spiral&age=2&seed=12345&paused=1，方便把某个状态发给别人看。 */
	function applyUrlParams() {
		const params = new URLSearchParams(location.search);
		const presetId = params.get('preset');
		if (presetId) {
			const preset = Presets.PRESETS.find((item) => item.id === presetId || item.style === presetId);
			if (preset) applyPreset(preset, true);
		}
		if (params.get('seed')) {
			state.seed = params.get('seed');
			$('#seedInput').value = state.seed;
			rebuildPlayback();
		}
		if (params.get('age')) {
			const age = clamp(Number(params.get('age')) || 0, 0, state.def.duration);
			state.age = age;
			state.playing = params.get('paused') !== '1';
			rebuildPlayback();
			updateTransport();
		}
		if (params.get('ground') === '1') enableGround(true);
		if (params.get('grid') === '0') {
			state.showGrid = false;
			$('#chkGrid').checked = false;
		}
	}

	/** 贴图清单是生成产物：没有时静默退回程序化形状，不阻塞启动。 */
	function loadSpriteManifestFile() {
		const script = document.createElement('script');
		script.src = 'assets/particles/manifest.js';
		script.onload = () => {
			loadSpriteManifest();
			if (sectionNodes.size) refreshSections();
			updateOutput();
		};
		script.onerror = () => { /* 还没跑 sync-assets，直接用程序化形状 */ };
		document.head.append(script);
	}

	function start() {
		loadSpriteManifestFile();
		const initial = normalizeDef(Fx.parseDefinition(Presets.PRESETS[0].json));
		Object.assign(state.cameraView, state.camera);
		state.docs = [{ key: state.docSeq++, def: initial, id: 'my_effect', libraryId: null, dirty: false }];
		state.activeDoc = 0;
		state.rootDef = initial;
		state.def = initial;
		state.seed = '12345';
		buildStyleGrid();
		buildPresetList();
		loadLibrary();
		renderLibrary();
		rebuildInspector();
		setupEvents();
		resize();
		ensureBound();
		updateChrome();
		renderTabs();
		applyUrlParams();
		requestAnimationFrame((t) => { state.lastFrame = t; requestAnimationFrame(loop); });
		// 调试入口：控制台里可以直接改状态、取当前缓冲
		window.__studio = {
			state,
			view,
			gridLines,
			/** 把世界点投到画布坐标，供自动化测试定位粒子。 */
			projectPoint(x, y, z) {
				const cam = cameraBasis();
				const p = project(cam, x, y, z);
				return p ? [proj[0], proj[1], proj[2]] : null;
			},
			pickAt(screenX, screenY) {
				return pickUnderCursor({ clientX: screenX, clientY: screenY });
			},
			debugRender(count) {
				const buffer = state.playback ? state.playback.sample(state.age, false) : null;
				if (!buffer || !state.bound) return null;
				const appearance = state.bound.appearance;
				const plan = buildSpritePlan(appearance, state.age);
				const cam = cameraBasis();
				const rows = [];
				for (let i = 0; i < Math.min(count || 3, buffer.count); i++) {
					const depth = (buffer.x[i] - cam.pos[0]) * cam.fwd[0]
						+ (buffer.y[i] - cam.pos[1]) * cam.fwd[1]
						+ (buffer.z[i] - cam.pos[2]) * cam.fwd[2];
					const sprite = textureFor(plan.fixed !== null ? plan.fixed
						: (plan.files ? particleVariantFile(plan.files, i) : null), plan.shape, buffer.argb[i]);
					const sc = depth > 0 ? view.focal / depth : 0;
					const raw = buffer.size[i] * sc;
					const minSize = sprite.width < 64 ? sprite.width : 2;
					rows.push({
						depth: Math.round(depth),
						worldSize: +buffer.size[i].toFixed(3),
						rawPx: Math.round(raw),
						drawnPx: Math.round(snapTextureSize(sprite, Math.max(minSize, raw))),
						sprite: sprite.width + 'x' + sprite.height,
						alpha: +buffer.alpha[i].toFixed(2),
						file: plan.fixed || (plan.files ? plan.files[0] : null),
					});
				}
				return { focal: Math.round(view.focal), canvas: [view.w, view.h], rows };
			},
			debugTexture() {
				const appearance = state.def.appearance;
				const plan = buildSpritePlan(appearance, state.age);
				const file = plan.fixed !== null ? plan.fixed : (plan.files ? plan.files[0] : null);
				const record = file ? imageCache.get(file) : null;
				const canvas = textureFor(file, plan.shape, 0xffffffff);
				return {
					sprite: appearance.sprite,
					mode: state.spriteMode,
					plan: { fixed: plan.fixed, files: plan.files, shape: plan.shape },
					file,
					ready: record ? record.ready : null,
					failed: record ? record.failed : null,
					natural: record && record.img ? [record.img.naturalWidth, record.img.naturalHeight] : null,
					tinted: [canvas.width, canvas.height],
					entries: SPRITE_ENTRIES.size,
					images: imageCache.size,
				};
			},
			applyPreset,
			selectStyle,
			frameEffect,
			sample: (age) => (state.playback ? state.playback.frame(age === undefined ? state.age : age) : null),
			cameraBasis,
			commit,
		};
	}

	start();
})();
