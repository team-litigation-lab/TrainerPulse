import { createRoot } from 'react-dom/client';
import '../theme.css';
import './survey.css';
import { SurveyPage } from './SurveyPage';

createRoot(document.getElementById('root')!).render(<SurveyPage />);
