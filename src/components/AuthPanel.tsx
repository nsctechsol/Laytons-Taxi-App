import React, { useEffect, useRef, useState } from 'react';
import type { ConfirmationResult, RecaptchaVerifier } from 'firebase/auth';
import { CheckCircle2, Lock, Phone, User } from 'lucide-react';
import { apiFetch, savePortalSession } from '../lib/api.ts';
import { PhoneEntry, dialFor, toE164 } from './PhoneEntry.tsx';
import type { AuthUser, PortalRole } from '../types.ts';

interface AuthPanelProps {
  portal: PortalRole;
  onAuthenticated: (user: AuthUser, token: string) => void;
}

export const AuthPanel: React.FC<AuthPanelProps> = ({ portal, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Shared OTP state
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [phoneIso, setPhoneIso] = useState('CA');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const confirmationRef = useRef<ConfirmationResult | null>(null);
  const verifierRef = useRef<RecaptchaVerifier | null>(null);

  // Customer Register fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [country, setCountry] = useState('Canada');
  const [city, setCity] = useState('Truro');
  const [profilePic, setProfilePic] = useState<File | null>(null);

  // Reset password
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    setMode('login');
    setError(null);
    setNotice(null);
    setOtpSent(false);
    setOtpVerified(false);
    confirmationRef.current = null;
  }, [portal]);

  const handleSendOtp = async (purpose: 'register' | 'reset_password') => {
    setError(null);
    setNotice(null);
    if (!phoneDigits.trim()) {
      setError(dialFor(phoneIso) === '+1' ? 'Enter the 10-digit mobile number.' : 'Enter your mobile number.');
      return;
    }
    if (dialFor(phoneIso) === '+1' && phoneDigits.length !== 10) {
      setError('Enter the 10-digit mobile number.');
      return;
    }
    const mobile = toE164(phoneIso, phoneDigits);
    setLoading(true);
    try {
      const { sendPhoneCode } = await import('../lib/phoneCode.ts');
      confirmationRef.current = await sendPhoneCode(mobile, verifierRef);
      setOtpSent(true);
      setOtpVerified(false);
      setNotice('We sent a 6-digit code by text. It expires in a few minutes.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send the code.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (purpose: 'register' | 'reset_password') => {
    setError(null);
    if (!confirmationRef.current) {
      setError('Request a code first.');
      return;
    }
    setLoading(true);
    try {
      const { confirmPhoneCode } = await import('../lib/phoneCode.ts');
      const idToken = await confirmPhoneCode(confirmationRef.current, otpCode);
      const mobile = toE164(phoneIso, phoneDigits);
      await apiFetch(null, '/api/auth/verify-firebase', {
        method: 'POST',
        body: JSON.stringify({ mobile, id_token: idToken, purpose }),
      });
      setOtpVerified(true);
      setNotice('Mobile number verified.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The code could not be checked.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const phone = toE164(phoneIso, phoneDigits);
    const id =
      portal === 'admin' ? identifier.trim() : portal === 'driver' ? phone : loginEmail.trim() || phone;
    if (!id) {
      setError(
        portal === 'admin'
          ? 'Enter your email.'
          : portal === 'driver'
            ? 'Enter the phone number the office gave you.'
            : 'Enter your 10-digit mobile number or email.'
      );
      return;
    }
    if (portal !== 'admin' && (portal === 'driver' || !loginEmail.trim()) && dialFor(phoneIso) === '+1' && phoneDigits.length !== 10) {
      setError('Enter the 10-digit mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>(null, '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: id, password: loginPassword, role: portal }),
      });
      savePortalSession(portal, res.token, res.user);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCustomerRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!otpVerified && !otpCode.trim()) {
      setError('Verify your mobile number via OTP first.');
      return;
    }
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('full_name', fullName);
      fd.append('mobile', toE164(phoneIso, phoneDigits));
      if (email) fd.append('email', email);
      fd.append('password', password);
      fd.append('confirm_password', confirmPassword);
      fd.append('country', country);
      fd.append('city', city);
      if (otpCode) fd.append('otp', otpCode.trim());
      if (profilePic) fd.append('profile_picture', profilePic);

      const res = await apiFetch<{ token: string; user: AuthUser }>(null, '/api/auth/register-customer', {
        method: 'POST',
        body: fd,
      });
      savePortalSession('customer', res.token, res.user);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>(null, '/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ mobile: toE164(phoneIso, phoneDigits), otp: otpCode.trim(), new_password: newPassword }),
      });
      setNotice(res.message);
      setMode('login');
      setIdentifier(toE164(phoneIso, phoneDigits));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const screen = portal === 'driver' && mode === 'register' ? 'login' : mode;
  const portalLabel =
    portal === 'customer' ? 'Book a ride' : portal === 'driver' ? 'Driver sign in' : 'Dispatch office';

  return (
    <div className="mx-auto my-4 max-w-2xl px-3 pb-[env(safe-area-inset-bottom)] sm:my-8 sm:px-4">
      <div id="firebase-recaptcha" />
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 md:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-100">
          <div>
            <p className="text-xs font-medium text-amber-700">{portalLabel}</p>
            <h2 className="text-2xl font-bold text-slate-900 mt-0.5">
              {screen === 'login'
                ? 'Sign in to continue'
                : screen === 'register'
                  ? 'Create Customer Account'
                  : 'Reset Password'}
            </h2>
            {portal === 'driver' && screen === 'login' && (
              <p className="mt-2 max-w-sm text-xs leading-relaxed text-slate-500">
                The office creates driver accounts. Sign in with the phone number they gave you.
              </p>
            )}
          </div>

          {portal === 'customer' && (
            <div className="flex w-full items-center gap-1 rounded-lg bg-slate-100 p-1 sm:w-auto">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`min-h-11 flex-1 rounded-md px-3 py-2 text-sm font-semibold transition-colors cursor-pointer sm:flex-none ${
                  screen === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`min-h-11 flex-1 rounded-md px-3 py-2 text-sm font-semibold transition-colors cursor-pointer sm:flex-none ${
                  screen === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Register
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
            {notice}
          </div>
        )}

        {screen === 'login' && (
          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {portal === 'admin' ? 'Email' : 'Mobile number'}
              </label>
              {portal === 'admin' ? (
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Office email"
                    className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <PhoneEntry
                    iso={phoneIso}
                    digits={phoneDigits}
                    onIso={(iso) => {
                      setPhoneIso(iso);
                      setPhoneDigits('');
                    }}
                    onDigits={setPhoneDigits}
                    required={portal === 'driver' || !loginEmail.trim()}
                  />
                  {portal !== 'driver' && (
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">Or email</label>
                      <input
                        type="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="name@email.com"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => {
                  setMode('reset');
                  setError(null);
                  setNotice(null);
                }}
                className="min-h-11 text-sm font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
              >
                Forgot password?
              </button>
              <button
                type="submit"
                disabled={loading}
                className="min-h-12 w-full rounded-lg bg-slate-900 px-6 py-3 text-base font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer sm:w-auto"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </div>
          </form>
        )}

        {screen === 'reset' && (
          <form onSubmit={handleResetPassword} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Registered mobile number</label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <PhoneEntry
                  iso={phoneIso}
                  digits={phoneDigits}
                  onIso={(iso) => {
                    setPhoneIso(iso);
                    setPhoneDigits('');
                    setOtpVerified(false);
                  }}
                  onDigits={(digits) => {
                    setPhoneDigits(digits);
                    setOtpVerified(false);
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleSendOtp('reset_password')}
                  disabled={loading}
                  className="min-h-12 w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer sm:w-auto"
                >
                  Text me the code
                </button>
              </div>
            </div>

            {otpSent && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">6-Digit OTP</label>
                  <input
                    type="text"
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono-num focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setMode('login')}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Back to Sign In
              </button>
              <button
                type="submit"
                disabled={loading || !otpSent}
                className="min-h-12 w-full rounded-lg bg-slate-900 px-6 py-3 text-base font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer sm:w-auto"
              >
                Update Password
              </button>
            </div>
          </form>
        )}

        {screen === 'register' && portal === 'customer' && (
          <form onSubmit={handleCustomerRegister} className="mt-6 space-y-4">
            {/* Mobile OTP step */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-amber-600" />
                  We'll text a code to this phone
                </span>
                {otpVerified && (
                  <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <PhoneEntry
                  iso={phoneIso}
                  digits={phoneDigits}
                  onIso={(iso) => {
                    setPhoneIso(iso);
                    setPhoneDigits('');
                    setOtpVerified(false);
                  }}
                  onDigits={(digits) => {
                    setPhoneDigits(digits);
                    setOtpVerified(false);
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleSendOtp('register')}
                  disabled={loading}
                  className="min-h-12 w-full rounded-lg bg-amber-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer sm:w-auto"
                >
                  {otpSent ? 'Resend code' : 'Text me the code'}
                </button>
              </div>
              {otpSent && !otpVerified && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter 6-digit OTP"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num focus:border-slate-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleVerifyOtp('register')}
                    disabled={loading}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    Verify Code
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address (Optional)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Country *</label>
                <input
                  type="text"
                  required
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">City *</label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Password *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Profile Picture (Optional)</label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setProfilePic(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white hover:file:bg-slate-50"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !otpVerified}
              className="min-h-12 w-full rounded-lg bg-slate-900 py-3 text-base font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Creating Account...' : 'Complete Customer Registration'}
            </button>
          </form>
        )}

      </div>
    </div>
  );
};
