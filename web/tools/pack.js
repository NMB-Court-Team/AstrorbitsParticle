/*
 * pack.js — 把 web/ 连同贴图资源打包到 build/
 *
 *   node web/tools/pack.js
 *
 * 产物：
 *   build/web/                          可直接双击 index.html 打开的目录
 *   build/astrorbitsparticle-web-<版本>.zip   同一份内容，解压后是一个 web/ 目录
 *
 * 包含 web/ 下的全部内容（含 assets/particles 里本机生成的清单与原版贴图）；
 * build/ 在 .gitignore 里，产物不会进版本库。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const WEB = path.join(ROOT, 'web');
const BUILD = path.join(ROOT, 'build');
const OUT_DIR = path.join(BUILD, 'web');

function readVersion() {
	const props = fs.readFileSync(path.join(ROOT, 'gradle.properties'), 'utf8');
	const match = /^version=(.+)$/m.exec(props);
	return match ? match[1].trim() : 'dev';
}

function listFiles(dir, base) {
	const out = [];
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		const stat = fs.statSync(full);
		if (stat.isDirectory()) out.push(...listFiles(full, base));
		else out.push(path.relative(base, full).replace(/\\/g, '/'));
	}
	return out;
}

// ───────────────────────── 最小 zip 写入（deflate） ─────────────────────────
const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(buffer) {
	let c = 0xffffffff;
	for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function writeZip(entries, target) {
	const chunks = [];
	const central = [];
	let offset = 0;
	// 固定时间戳，内容相同则字节相同
	const dosTime = 0;
	const dosDate = 0x0021;

	for (const entry of entries) {
		const nameBuffer = Buffer.from(entry.name, 'utf8');
		const raw = entry.data;
		const compressed = zlib.deflateRawSync(raw, { level: 9 });
		const useDeflate = compressed.length < raw.length;
		const body = useDeflate ? compressed : raw;
		const crc = crc32(raw);

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6);
		local.writeUInt16LE(useDeflate ? 8 : 0, 8);
		local.writeUInt16LE(dosTime, 10);
		local.writeUInt16LE(dosDate, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(raw.length, 22);
		local.writeUInt16LE(nameBuffer.length, 26);
		local.writeUInt16LE(0, 28);
		chunks.push(local, nameBuffer, body);

		const header = Buffer.alloc(46);
		header.writeUInt32LE(0x02014b50, 0);
		header.writeUInt16LE(20, 4);
		header.writeUInt16LE(20, 6);
		header.writeUInt16LE(0x0800, 8);
		header.writeUInt16LE(useDeflate ? 8 : 0, 10);
		header.writeUInt16LE(dosTime, 12);
		header.writeUInt16LE(dosDate, 14);
		header.writeUInt32LE(crc, 16);
		header.writeUInt32LE(body.length, 20);
		header.writeUInt32LE(raw.length, 24);
		header.writeUInt16LE(nameBuffer.length, 28);
		header.writeUInt32LE(offset, 42);
		central.push(header, nameBuffer);

		offset += local.length + nameBuffer.length + body.length;
	}

	const centralBuffer = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(centralBuffer.length, 12);
	end.writeUInt32LE(offset, 16);

	fs.writeFileSync(target, Buffer.concat([...chunks, centralBuffer, end]));
	return fs.statSync(target).size;
}

// ───────────────────────── 主流程 ─────────────────────────
function main() {
	const version = readVersion();
	const files = listFiles(WEB, WEB);

	fs.rmSync(OUT_DIR, { recursive: true, force: true });
	for (const file of files) {
		const target = path.join(OUT_DIR, file);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.copyFileSync(path.join(WEB, file), target);
	}

	const entries = files.map((file) => ({
		name: 'web/' + file,
		data: fs.readFileSync(path.join(WEB, file)),
	}));
	const zipName = `astrorbitsparticle-web-${version}.zip`;
	const zipSize = writeZip(entries, path.join(BUILD, zipName));

	const totalBytes = entries.reduce((sum, entry) => sum + entry.data.length, 0);
	const kb = (bytes) => (bytes / 1024).toFixed(0) + ' KB';
	console.log(`[pack] ${files.length} 个文件，原始 ${kb(totalBytes)} → build/web/`);
	console.log(`[pack] build/${zipName}  ${kb(zipSize)}`);
	console.log('[pack] 打开 build/web/index.html 即可使用');
}

main();
