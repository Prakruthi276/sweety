import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/authContext';

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // Chat state lives here so it survives navigation between pages
  const [chatMessages, setChatMessages] = useState([]);
  const [chatStreaming, setChatStreaming] = useState(false);
  const [chatError, setChatError] = useState('');

  const onLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="shell">
      <header className="topbar">
        <strong className="brand">Sweety</strong>
        <nav>
          <NavLink to="/" end>Readings</NavLink>
          <NavLink to="/reports">Reports</NavLink>
          <NavLink to="/chat">AI Chat</NavLink>
        </nav>
        <div className="user">
          <span>{user.name}</span>
          <button type="button" className="link" onClick={onLogout}>Log out</button>
        </div>
      </header>
      <main className="content">
        <Outlet context={{ chatMessages, setChatMessages, chatStreaming, setChatStreaming, chatError, setChatError }} />
      </main>
    </div>
  );
}
