import React, { useEffect, useRef, useState } from 'react';
import type { ConfirmationResult, RecaptchaVerifier } from 'firebase/auth';
import { CheckCircle2, FileText, KeyRound, Lock, Phone, ShieldCheck, Upload, User } from 'lucide-react';
import { apiFetch, savePortalSession } from '../lib/api.ts';
import { PhoneEntry, dialFor, toE164 } from './PhoneEntry.tsx';
import type { AuthUser, PortalRole, VehicleCategory } from '../types.ts';

interface AuthPanelProps {
  portal: PortalRole;
  onAuthenticated: (user: AuthUser, token: string) => void;
}

export const AuthPanel: React.FC<AuthPanelProps> = ({ portal, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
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

  // Driver extra fields
  const [nationality, setNationality] = useState('');
  const [residentialAddress, setResidentialAddress] = useState('');
  const [vehicleMake, setVehicleMake] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleYear, setVehicleYear] = useState('2023');
  const [vehicleColor, setVehicleColor] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [vehicleCategoryId, setVehicleCategoryId] = useState<string>('2');
  const [passengerSeats, setPassengerSeats] = useState('4');
  const [vehiclePhoto, setVehiclePhoto] = useState<File | null>(null);
  const [docLicense, setDocLicense] = useState<File | null>(null);
  const [docRegistration, setDocRegistration] = useState<File | null>(null);
  const [docInsurance, setDocInsurance] = useState<File | null>(null);
  const [docIdentity, setDocIdentity] = useState<File | null>(null);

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

  useEffect(() => {
    if (portal === 'driver') {
      apiFetch<{ categories: VehicleCategory[] }>(null, '/api/categories')
        .then((res) => {
          setCategories(res.categories);
          if (res.categories[0]) {
            setVehicleCategoryId(String(res.categories[0].id));
          }
        })
        .catch(() => {});
    }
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
    const id = portal === 'admin' ? identifier.trim() : loginEmail.trim() || phone;
    if (!id) {
      setError(portal === 'admin' ? 'Enter your email.' : 'Enter your 10-digit mobile number or email.');
      return;
    }
    if (portal !== 'admin' && !loginEmail.trim() && dialFor(phoneIso) === '+1' && phoneDigits.length !== 10) {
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

  const handleDriverRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!otpVerified && !otpCode.trim()) {
      setError('Verify your mobile number via OTP first.');
      return;
    }
    if (!docLicense || !docRegistration || !docInsurance || !docIdentity) {
      setError('All 4 driver documents are required.');
      return;
    }
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('full_name', fullName);
      fd.append('mobile', toE164(phoneIso, phoneDigits));
      fd.append('email', email);
      fd.append('password', password);
      fd.append('nationality', nationality);
      fd.append('city', city);
      fd.append('residential_address', residentialAddress);
      fd.append('vehicle_make', vehicleMake);
      fd.append('vehicle_model', vehicleModel);
      fd.append('vehicle_year', vehicleYear);
      fd.append('vehicle_color', vehicleColor);
      fd.append('vehicle_registration_number', vehiclePlate);
      fd.append('vehicle_category_id', vehicleCategoryId);
      fd.append('passenger_seats', passengerSeats);
      if (otpCode) fd.append('otp', otpCode.trim());
      if (profilePic) fd.append('profile_picture', profilePic);
      if (vehiclePhoto) fd.append('vehicle_photo', vehiclePhoto);
      fd.append('driving_license', docLicense);
      fd.append('vehicle_registration', docRegistration);
      fd.append('insurance', docInsurance);
      fd.append('identity', docIdentity);

      const res = await apiFetch<{ token: string; user: AuthUser }>(null, '/api/auth/register-driver', {
        method: 'POST',
        body: fd,
      });
      savePortalSession('driver', res.token, res.user);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Driver registration failed.');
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
              {mode === 'login'
                ? 'Sign in to continue'
                : mode === 'register'
                  ? 'Create Customer Account'
                  : 'Reset Password'}
            </h2>
            {portal === 'driver' && mode === 'login' && (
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
                  mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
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
                  mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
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

        {mode === 'login' && (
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
                    required={!loginEmail.trim()}
                  />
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

        {mode === 'reset' && (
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

        {mode === 'register' && portal === 'customer' && (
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

        {mode === 'register' && portal === 'driver' && (
          <form onSubmit={handleDriverRegister} className="mt-6 space-y-6">
            {/* Step 1: Mobile OTP */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                  1. We'll text a code to this phone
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

            {/* Step 2: Personal Information */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">2. Personal Information</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Full Name *"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="email"
                  required
                  placeholder="Email Address *"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Password (min 6 chars) *"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Nationality *"
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="City *"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Residential Address *"
                  value={residentialAddress}
                  onChange={(e) => setResidentialAddress(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Driver Profile Photo</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setProfilePic(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white"
                />
              </div>
            </div>

            {/* Step 3: Vehicle Information */}
            <div className="space-y-3 pt-4 border-t border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">3. Vehicle Information</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Make (e.g. Toyota) *"
                  value={vehicleMake}
                  onChange={(e) => setVehicleMake(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Model (e.g. Camry) *"
                  value={vehicleModel}
                  onChange={(e) => setVehicleModel(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  required
                  min={2005}
                  max={2027}
                  placeholder="Year *"
                  value={vehicleYear}
                  onChange={(e) => setVehicleYear(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
                <input
                  type="text"
                  required
                  placeholder="Color *"
                  value={vehicleColor}
                  onChange={(e) => setVehicleColor(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Registration Plate *"
                  value={vehiclePlate}
                  onChange={(e) => setVehiclePlate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase"
                />
                <select
                  value={vehicleCategoryId}
                  onChange={(e) => setVehicleCategoryId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.passenger_capacity} seats)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Passenger Seats</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={passengerSeats}
                    onChange={(e) => setPassengerSeats(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Vehicle Photograph</label>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => setVehiclePhoto(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Step 4: Mandatory Documents */}
            <div className="space-y-3 pt-4 border-t border-slate-100">
              <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0 text-amber-600" />
                  Required documents
                </h3>
                <span className="text-xs text-slate-500">JPG, PNG, or PDF. The office reviews these before you drive.</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { label: 'Driving License *', file: docLicense, setter: setDocLicense },
                  { label: 'Vehicle Registration Document *', file: docRegistration, setter: setDocRegistration },
                  { label: 'Insurance Document *', file: docInsurance, setter: setDocInsurance },
                  { label: 'National ID / Passport *', file: docIdentity, setter: setDocIdentity },
                ].map((item, i) => (
                  <label
                    key={i}
                    className="flex flex-col gap-1.5 rounded-lg border border-slate-200 p-3 bg-slate-50 hover:bg-slate-100 cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      {item.label}
                    </span>
                    <input
                      type="file"
                      required
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => item.setter(e.target.files?.[0] || null)}
                      className="text-xs text-slate-600"
                    />
                    {item.file && (
                      <span className="text-xs text-emerald-700 font-medium flex items-center gap-1">
                        <Upload className="w-3 h-3" /> {item.file.name}
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !otpVerified}
              className="min-h-12 w-full rounded-lg bg-slate-900 py-3 text-base font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Submitting Application...' : 'Submit Driver Application for Approval'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
