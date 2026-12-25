'use strict';
/**
 * qm_save.js - Schnimo's own files written so a power cut can't empty them (pull bests and reports, light shows,
 * presets, the last fault scan, what the car has sent), and without holding up the screen: kit/savefile.js.
 *
 *   write(file, text)    throws where the folder can't be written, as fs.writeFileSync would (callers keep their try)
 *   read(file)           the file's text, one still being written included
 *   remove(file)
 */
const S = require('./kit/savefile');
module.exports = { write: S.write, read: S.read, remove: S.remove };
