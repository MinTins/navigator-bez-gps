import './styles/main.css';
import { App } from './app/App.js';

const app = new App().start();

// корисно для налагодження в консолі браузера
window.navigatorApp = app;
