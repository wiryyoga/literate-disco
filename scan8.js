'use strict';
const db = require('/opt/premier/db.js');
const Q = db.db;
const d7 = Date.now() - 7 * 86400000;
const GPT = "(model LIKE 'gpt%' OR model LIKE 'pro-gpt%')";
console.log('TOP_USERS_7D', JSON.stringify(Q.prepare(`SELECT u.login, COUNT(*) req, COALESCE(SUM(l.in_tok),0) itok FROM api_log l JOIN users u ON u.id=l.uid WHERE l.at>=? AND ${GPT} GROUP BY l.uid ORDER BY itok DESC LIMIT 8`).all(d7)));
const tot = Q.prepare(`SELECT COUNT(*) c, COALESCE(SUM(in_tok),0) itok FROM api_log WHERE at>=? AND ${GPT}`).get(d7);
console.log('TOTAL', JSON.stringify(tot));
// кто это был на пике 11-14 04:33-04:39 UTC
const from = Date.UTC(2026, 10, 14, 4, 30), to = Date.UTC(2026, 10, 14, 4, 45);
console.log('BURST_1114', JSON.stringify(Q.prepare(`SELECT u.login, COUNT(*) c FROM api_log l JOIN users u ON u.id=l.uid WHERE l.at>=? AND l.at<? GROUP BY l.uid ORDER BY c DESC LIMIT 5`).all(from * 1000, to * 1000)));
console.log('END8');

