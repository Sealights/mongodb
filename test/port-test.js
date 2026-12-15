'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var pkg = require('../package.json');
var lockRaw = fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8');

assert.strictEqual(pkg.version, '3.0.0');
assert.strictEqual(pkg.dependencies.mongodb, '7.8.0');
assert.ok(/"mongodb":\s*"7\.8\.0"/.test(lockRaw), 'lockfile should resolve mongodb@7.8.0');
assert.ok(!/3\.5\.9/.test(lockRaw), 'lockfile must not contain mongodb@3.5.9');

var stubState = resetStubState();

function resetStubState() {
  return {
    connectCalls: [],
    closeCalls: [],
    connectReject: null,
    closeReject: null,
    dbThrow: null,
    commandReject: null,
    collections: {},
    dbCalls: [],
    lastCollection: null
  };
}

function makeCollection(name) {
  var col = {
    name: name,
    calls: [],
    findFilter: null,
    findSort: null
  };
  col.find = function (filter) {
    col.calls.push(['find', filter]);
    col.findFilter = filter;
    return {
      sort: function (sort) {
        col.findSort = sort;
        return {
          toArray: function () {
            if (stubState.commandReject) return Promise.reject(stubState.commandReject);
            return Promise.resolve([{ sorted: true, name: name }]);
          }
        };
      },
      toArray: function () {
        if (stubState.commandReject) return Promise.reject(stubState.commandReject);
        return Promise.resolve([{ found: true, name: name }]);
      }
    };
  };
  col.insertMany = function (docs, opts) {
    col.calls.push(['insertMany', docs, opts]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ insertedCount: docs.length });
  };
  col.insertOne = function (doc, opts) {
    col.calls.push(['insertOne', doc, opts]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ insertedCount: 1 });
  };
  col.deleteMany = function (filter) {
    col.calls.push(['deleteMany', filter]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ deletedCount: 2 });
  };
  col.deleteOne = function (filter) {
    col.calls.push(['deleteOne', filter]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ deletedCount: 1 });
  };
  col.rename = function (newName) {
    col.calls.push(['rename', newName]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve(newName);
  };
  col.createIndex = function (spec, opts) {
    col.calls.push(['createIndex', spec, opts]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve(opts.name);
  };
  col.dropIndex = function (indexName) {
    col.calls.push(['dropIndex', indexName]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ ok: 1 });
  };
  col.indexInformation = function () {
    col.calls.push(['indexInformation']);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ idx_a: {} });
  };
  col.updateOne = function (q, u, o) {
    col.calls.push(['updateOne', q, u, o]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ modifiedCount: 1 });
  };
  col.updateMany = function (q, u, o) {
    col.calls.push(['updateMany', q, u, o]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ modifiedCount: 3 });
  };
  stubState.collections[name] = col;
  stubState.lastCollection = col;
  return col;
}

var fakeDb = {
  collection: function (name) {
    fakeDb.calls.push(['collection', name]);
    return makeCollection(name);
  },
  createCollection: function (name) {
    fakeDb.calls.push(['createCollection', name]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ collectionName: name });
  },
  dropCollection: function (name) {
    fakeDb.calls.push(['dropCollection', name]);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve(true);
  },
  dropDatabase: function () {
    fakeDb.calls.push(['dropDatabase']);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve({ ok: 1 });
  },
  collections: function () {
    fakeDb.calls.push(['collections']);
    if (stubState.commandReject) return Promise.reject(stubState.commandReject);
    return Promise.resolve([{ collectionName: 'a' }]);
  },
  calls: []
};

var fakeClient = {
  db: function (dbName) {
    stubState.dbCalls.push(dbName);
    if (stubState.dbThrow) throw stubState.dbThrow;
    return fakeDb;
  },
  close: function () {
    stubState.closeCalls.push(1);
    if (stubState.closeReject) return Promise.reject(stubState.closeReject);
    return Promise.resolve();
  }
};

function installMongoStub() {
  var mongodbPath = require.resolve('mongodb', { paths: [path.join(__dirname, '..')] });
  require.cache[mongodbPath] = {
    id: mongodbPath,
    filename: mongodbPath,
    loaded: true,
    exports: {
      MongoClient: {
        connect: function (url) {
          stubState.connectCalls.push({
            url: url,
            argc: arguments.length,
            second: arguments[1]
          });
          if (stubState.connectReject) return Promise.reject(stubState.connectReject);
          return Promise.resolve(fakeClient);
        }
      }
    }
  };
}

installMongoStub();
var driver = require('../');

var log = require('db-migrate-shared').log;
var internals = {
  mod: { log: log },
  migrationTable: 'migrations',
  defaultDatabase: 'my-db'
};

function connectDriver(config) {
  return new Promise(function (resolve, reject) {
    driver.connect(config, internals, function (err, d) {
      if (err) reject(err);
      else resolve(d);
    });
  });
}

function run(d, command, collection, options) {
  return new Promise(function (resolve, reject) {
    d._run(command, collection, options, function (err, result) {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

function closeDriver(d) {
  return new Promise(function (resolve, reject) {
    d.close(function (err) {
      if (err) reject(err);
      else resolve();
    });
  });
}

(async function main() {
  // connection string (exports.connect) — no MongoClient.connect
  var connectErr;
  var connected;
  try {
    connected = await connectDriver({
      database: 'my-db',
      host: 'cluster.example.com',
      useSrvRecord: 'true',
      user: 'user@name',
      password: 'p@ss',
      ssl: true,
      authSource: 'admin',
      replicaSet: 'rs0'
    });
  } catch (e) {
    connectErr = e;
  }
  assert.strictEqual(connectErr, undefined);
  assert.ok(connected.connectionString.includes('mongodb+srv://'));
  assert.ok(connected.connectionString.includes(encodeURIComponent('user@name')));
  assert.ok(connected.connectionString.includes(encodeURIComponent('p@ss')));
  assert.ok(connected.connectionString.includes('ssl=true'));
  assert.ok(connected.connectionString.includes('authSource=admin'));
  assert.ok(connected.connectionString.includes('replicaSet=rs0'));
  assert.strictEqual(stubState.connectCalls.length, 0);

  var d = connected;
  d.defaultDatabase = 'my-db';

  // dry-run
  d.internals.dryRun = true;
  await run(d, 'find', 'c', {});
  assert.strictEqual(stubState.connectCalls.length, 0);
  d.internals.dryRun = false;

  var url = 'mongodb://localhost:27017/my-db';
  d.connectionString = url;

  // find with sort (no query in options — undefined filter)
  await run(d, 'find', 'migs', { sort: { run_on: -1 } });
  var migs = stubState.collections.migs;
  assert.deepStrictEqual(migs.findSort, { run_on: -1 });
  assert.strictEqual(stubState.connectCalls[0].url, url);
  assert.strictEqual(stubState.connectCalls[0].argc, 1);
  assert.strictEqual(stubState.connectCalls[0].second, undefined);
  assert.strictEqual(stubState.closeCalls.length, 1);

  // find without sort
  stubState.connectCalls = [];
  stubState.closeCalls = [];
  await run(d, 'find', 'items', { x: 1 });
  assert.deepStrictEqual(stubState.collections.items.findFilter, { x: 1 });
  assert.strictEqual(stubState.closeCalls.length, 1);

  // insert array / single
  stubState.closeCalls = [];
  await run(d, 'insert', 'c1', [{ a: 1 }, { a: 2 }]);
  assert.ok(stubState.collections.c1.calls.some(function (c) { return c[0] === 'insertMany'; }));
  stubState.closeCalls = [];
  await run(d, 'insert', 'c2', { a: 1 });
  assert.ok(stubState.collections.c2.calls.some(function (c) { return c[0] === 'insertOne'; }));

  // remove array / single
  stubState.closeCalls = [];
  await run(d, 'remove', 'c3', [{ id: 1 }]);
  assert.ok(stubState.collections.c3.calls.some(function (c) { return c[0] === 'deleteMany'; }));
  stubState.closeCalls = [];
  await run(d, 'remove', 'c4', { id: 1 });
  assert.ok(stubState.collections.c4.calls.some(function (c) { return c[0] === 'deleteOne'; }));

  await run(d, 'renameCollection', 'old', { newCollection: 'new' });
  assert.deepStrictEqual(stubState.collections.old.calls[0], ['rename', 'new']);

  await run(d, 'createIndex', 'idxcol', {
    columns: 'field_1',
    indexName: 'idx_field',
    unique: true
  });
  var idxCall = stubState.collections.idxcol.calls.find(function (c) { return c[0] === 'createIndex'; });
  assert.strictEqual(idxCall[1], 'field_1');
  assert.deepStrictEqual(idxCall[2], { name: 'idx_field', unique: true });

  await run(d, 'dropIndex', 'dcol', { indexName: 'idx_x' });
  assert.deepStrictEqual(stubState.collections.dcol.calls[0], ['dropIndex', 'idx_x']);

  await run(d, 'indexInformation', 'icol', null);
  assert.ok(stubState.collections.icol.calls.some(function (c) { return c[0] === 'indexInformation'; }));

  stubState.connectCalls = [];
  stubState.closeCalls = [];
  fakeDb.calls = [];
  await run(d, 'createCollection', 'newcoll', null);
  assert.ok(fakeDb.calls.some(function (c) { return c[0] === 'createCollection' && c[1] === 'newcoll'; }));
  assert.strictEqual(stubState.closeCalls.length, 1);

  await run(d, 'dropCollection', 'dropme', null);
  assert.ok(fakeDb.calls.some(function (c) { return c[0] === 'dropCollection'; }));

  await run(d, 'dropDatabase', 'ignored', null);
  assert.ok(fakeDb.calls.some(function (c) { return c[0] === 'dropDatabase'; }));

  await run(d, 'collections', null, null);
  assert.ok(fakeDb.calls.some(function (c) { return c[0] === 'collections'; }));

  await run(d, 'update', 'ucol', { query: { a: 1 }, update: { $set: { b: 2 } }, options: {} });
  assert.ok(stubState.collections.ucol.calls.some(function (c) { return c[0] === 'updateOne'; }));

  await run(d, 'updateMany', 'umcol', { query: { a: 1 }, update: { $set: { b: 2 } }, options: {} });
  assert.ok(stubState.collections.umcol.calls.some(function (c) { return c[0] === 'updateMany'; }));

  // getDbInstance — no close
  stubState.closeCalls = [];
  var dbInst = await run(d, 'getDbInstance', null, { run_on: new Date() });
  assert.strictEqual(dbInst, fakeDb);
  assert.strictEqual(stubState.closeCalls.length, 0);

  // D-13: command ok + close rejects
  stubState.closeReject = new Error('close failed');
  stubState.closeCalls = [];
  var inserted = await run(d, 'insert', 'okclose', { x: 1 });
  assert.deepStrictEqual(inserted, { insertedCount: 1 });
  assert.ok(stubState.closeCalls.length >= 1);
  stubState.closeReject = null;

  // D-13: command fails + close rejects
  stubState.commandReject = new Error('cmd failed');
  stubState.closeReject = new Error('close failed');
  stubState.closeCalls = [];
  var cmdErr;
  try {
    await run(d, 'insert', 'bad', { y: 1 });
  } catch (e) {
    cmdErr = e;
  }
  assert.strictEqual(cmdErr && cmdErr.message, 'cmd failed');
  assert.ok(stubState.closeCalls.length >= 1);
  stubState.commandReject = null;
  stubState.closeReject = null;

  // D-13: connect rejects — no close
  stubState.connectReject = new Error('connect failed');
  stubState.closeCalls = [];
  var connErr;
  try {
    await run(d, 'find', 'c', {});
  } catch (e) {
    connErr = e;
  }
  assert.strictEqual(connErr && connErr.message, 'connect failed');
  assert.strictEqual(stubState.closeCalls.length, 0);
  stubState.connectReject = null;

  // D-13: client.db throws + close rejects
  stubState.dbThrow = new Error('db boom');
  stubState.closeReject = new Error('close failed');
  stubState.closeCalls = [];
  var dbErr;
  try {
    await run(d, 'find', 'c', {});
  } catch (e) {
    dbErr = e;
  }
  assert.strictEqual(dbErr && dbErr.message, 'db boom');
  assert.ok(stubState.closeCalls.length >= 1);
  stubState.dbThrow = null;
  stubState.closeReject = null;

  // MongodbDriver.close() — no client.close
  stubState.closeCalls = [];
  await closeDriver(d);
  assert.strictEqual(stubState.closeCalls.length, 0);

  console.log('port-test.js: all assertions passed');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});