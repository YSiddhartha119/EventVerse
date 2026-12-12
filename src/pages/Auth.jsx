import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setSession } from '../lib/api';

const Auth = () => {
  const [role, setRole] = useState(''); // organizer, team_lead, volunteer
  const [isLogin, setIsLogin] = useState(true);
  const [formData, setFormData] = useState({ name: '', email: '', password: '' });
  const [pendingOtpEmail, setPendingOtpEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [infoMsg, setInfoMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const id = setInterval(() => {
      setCooldown(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [cooldown]);

  const resetOtpFlow = () => {
    setPendingOtpEmail('');
    setOtpCode('');
    setCooldown(0);
    setInfoMsg('');
    setError('');
  };

  const handleRoleSelect = (selectedRole) => {
    setRole(selectedRole);
    resetOtpFlow();
  };

  const completeAuth = async (data) => {
    setSession(data);
    const eventsRes = await api('/events');
    const events = await eventsRes.json();
    if (events && events.length > 0) {
      navigate(`/event/${events[0].id}`);
    } else {
      navigate('/home');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');

    const cleanEmail = formData.email.trim();
    if (!isLogin && !formData.name.trim()) {
      setError('Full name is required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!isLogin && formData.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (isLogin && !formData.password) {
      setError('Password is required.');
      return;
    }

    setLoading(true);

    try {
      if (isLogin) {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password: formData.password,
            globalRole: role,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Authentication failed');
        await completeAuth(data);
        return;
      }

      const res = await fetch('/api/auth/signup/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          email: cleanEmail,
          password: formData.password,
          globalRole: role,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not send verification code.');

      setPendingOtpEmail(data.email || cleanEmail.toLowerCase());
      setOtpCode('');
      setCooldown(data.cooldownSeconds || 60);
      setInfoMsg(data.message || `Verification code sent to ${cleanEmail}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    const cleanOtp = otpCode.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Please enter the 6-digit verification code.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/signup/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingOtpEmail, otp: cleanOtp }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed.');
      await completeAuth(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || loading) return;
    setError('');
    setInfoMsg('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/signup/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingOtpEmail }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not resend code.');
      setOtpCode('');
      setCooldown(data.cooldownSeconds || 60);
      setInfoMsg(data.message || `New code sent to ${pendingOtpEmail}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (!role) {
    return (
      <div className="auth-container">
        <div className="auth-header">
          <h1>EventVerse</h1>
          <p>Real-Time Event Coordination &amp; AI Operations</p>
          <p style={{ fontSize: '0.85rem', marginTop: '0.5rem', color: 'rgba(255,255,255,0.45)', fontStyle: 'italic' }}>
            Sign up with OTP-verified email &amp; role-locked login
          </p>
        </div>
        <div className="role-picker">
          <div className="role-card" onClick={() => handleRoleSelect('organizer')}>
            <div className="role-icon">🎪</div>
            <h3>I'm an Organizer</h3>
            <p>Create and manage entire events, schedules, and teams.</p>
          </div>
          <div className="role-card" onClick={() => handleRoleSelect('team_lead')}>
            <div className="role-icon">👥</div>
            <h3>I'm a Team Lead</h3>
            <p>Manage your volunteer team and communicate directly.</p>
          </div>
          <div className="role-card" onClick={() => handleRoleSelect('volunteer')}>
            <div className="role-icon">🙌</div>
            <h3>I'm a Volunteer</h3>
            <p>Join a team, view schedules, and help out at the event.</p>
          </div>
        </div>
      </div>
    );
  }

  const roleLabel = role === 'team_lead' ? 'Team Lead' : role.charAt(0).toUpperCase() + role.slice(1);

  return (
    <div className="auth-container">
      <button
        className="back-btn"
        onClick={() => {
          resetOtpFlow();
          setRole('');
        }}
      >
        ← Back to roles
      </button>

      <div className="auth-form-card">
        <div style={{ textAlign: 'center', marginBottom: '0.75rem' }}>
          <span className={`badge badge-${role}`}>{roleLabel}</span>
        </div>

        {pendingOtpEmail && !isLogin ? (
          <>
            <h2>Verify Your Email</h2>
            <p style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '1.25rem' }}>
              Enter the 6-digit verification code sent to <strong style={{ color: '#fff' }}>{pendingOtpEmail}</strong>
            </p>
            {infoMsg && <div className="info-msg">{infoMsg}</div>}
            {error && <div className="error-msg">{error}</div>}

            <form onSubmit={handleVerifyOtp} noValidate>
              <div className="form-group">
                <label>6-Digit Verification Code</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  data-testid="otp-input"
                  className="form-control otp-input"
                  placeholder="000000"
                  value={otpCode}
                  onChange={e => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>

              <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
                {loading ? 'Verifying...' : 'Verify & Create Account'}
              </button>
            </form>

            <div className="otp-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={cooldown > 0 || loading}
                onClick={handleResendOtp}
              >
                {cooldown > 0 ? `Resend Code (${cooldown}s)` : 'Resend Code'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={loading}
                onClick={() => {
                  setPendingOtpEmail('');
                  setOtpCode('');
                  setError('');
                  setInfoMsg('');
                }}
              >
                Edit details
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>{isLogin ? 'Welcome Back' : 'Create Account'}</h2>
            {error && <div className="error-msg">{error}</div>}

            <form onSubmit={handleSubmit} noValidate>
              {!isLogin && (
                <div className="form-group">
                  <label>Full Name</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                  />
                </div>
              )}
              <div className="form-group">
                <label>Email Address</label>
                <input
                  type="email"
                  className="form-control"
                  required
                  placeholder="you@example.com"
                  value={formData.email}
                  onChange={e => setFormData({ ...formData, email: e.target.value })}
                />
                {!isLogin && (
                  <small style={{ color: 'rgba(255,255,255,0.45)', fontSize: '0.8rem', marginTop: '0.3rem', display: 'block' }}>
                    We will email a 6-digit OTP to verify your inbox
                  </small>
                )}
              </div>
              <div className="form-group">
                <label>Password</label>
                <input
                  type="password"
                  className="form-control"
                  required
                  value={formData.password}
                  onChange={e => setFormData({ ...formData, password: e.target.value })}
                />
              </div>
              <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
                {loading ? 'Processing...' : (isLogin ? 'Sign In' : 'Send Verification Code')}
              </button>
            </form>

            <div className="auth-switch">
              {isLogin ? "Don't have an account?" : 'Already have an account?'}
              <button
                type="button"
                onClick={() => {
                  resetOtpFlow();
                  setIsLogin(!isLogin);
                }}
              >
                {isLogin ? 'Sign Up' : 'Sign In'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default Auth;
