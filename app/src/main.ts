import './styles.css';
import { startApp } from './app';
import { parseParams } from './params';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app');
void startApp(root, parseParams(window.location.search));
