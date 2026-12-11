import './styles.css';
import { startApp } from './app';
import { takeCallback } from './library/auth/callback';
import { browserSessionStorage } from './library/host';
import { parseParams } from './params';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app');
// First, before anything loads: read a login callback, remove it from the address bar and history, and take the pending login out of storage.
const callback = takeCallback(window.location, window.history, browserSessionStorage(), Date.now());
void startApp(root, parseParams(window.location.search), callback);
