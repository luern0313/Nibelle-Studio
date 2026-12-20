"use strict";

const path = require("node:path");
const {pathToFileURL} = require("node:url");

const studioDir = path.resolve(__dirname, "../studio");
const studioPath = path.join(studioDir, "index.html");
const studioURL = pathToFileURL(studioPath).href;

module.exports = {studioDir, studioPath, studioURL};
