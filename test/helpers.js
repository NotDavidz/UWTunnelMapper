// Load the browser data file and modules into Node for tests.
const fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");

function loadCampusData() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "app", "campus-data.js"), "utf8"), ctx);
  return ctx.window.CAMPUS_DATA;
}

const net = require("../app/network.js");
const W = require("../app/weather.js");
const R = require("../app/routing.js");
const S = require("../app/schedule.js");
const SAMPLE = require("../app/sample-schedule.js");
const data = loadCampusData();
const graph = R.createGraph(data, net);

module.exports = { root, data, net, W, R, S, SAMPLE, graph };
