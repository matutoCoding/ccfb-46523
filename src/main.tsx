import React from 'react';
import ReactDOM from 'react-dom/client';
import { ProjectProvider } from './store/ProjectContext';
import { App } from './App';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ProjectProvider>
      <App />
    </ProjectProvider>
  </React.StrictMode>
);
