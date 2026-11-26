'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const groups = require('../concert-presets.js');

const directory = path.resolve(__dirname, '../../src/main/resources/data/astrorbitsparticle/effects/concert');
const write = process.argv.includes('--write');
const presets = groups.flatMap(([, entries]) => entries);
const expected = new Map();

for (const preset of presets) {
	const name = /^astrorbitsparticle:concert\/([a-z0-9_]+)$/.exec(preset.id)?.[1];
	assert(name, `Invalid concert preset id: ${preset.id}`);
	const file = `${name}.json`;
	assert(!expected.has(file), `Duplicate concert preset id: ${preset.id}`);
	expected.set(file, preset.json + '\n');
}

if (write) {
	fs.mkdirSync(directory, { recursive: true });
	for (const [file, json] of expected) fs.writeFileSync(path.join(directory, file), json);
}

const files = fs.readdirSync(directory).filter((file) => file.endsWith('.json'));
assert.deepEqual(files.sort(), [...expected.keys()].sort(), 'Concert preset files differ from the editor catalog');
for (const [file, json] of expected) {
	const game = fs.readFileSync(path.join(directory, file), 'utf8');
	assert.equal(game.replace(/\r\n/g, '\n'), json, `${file} differs from the editor catalog`);
}

console.log(`[concert] ${presets.length} presets match the game resources`);
