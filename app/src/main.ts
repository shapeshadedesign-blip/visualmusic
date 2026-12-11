import './styles.css';
import { startApp } from './app';
import { takeCallback } from './library/auth/callback';
import { parseParams } from './params';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app');
// First, before anything loads: read a login callback and remove it from the address bar and history.
const callback = takeCallback(window.location, window.history);
void startApp(root, parseParams(window.location.search), callback);
