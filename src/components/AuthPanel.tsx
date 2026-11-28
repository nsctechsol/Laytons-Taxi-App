import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, KeyRound, Lock, Phone, ShieldCheck, Upload, User } from 'lucide-react';
import { apiFetch, savePortalSession } from '../lib/api.ts';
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
  const [otpMobile, setOtpMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [sandboxOtp, setSandboxOtp] = useState<string | null>(null);

  // Customer Register fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [country, setCountry] = useState('United States');
  const [city, setCity] = useState('');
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
    setSandboxOtp(null);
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
    setSandboxOtp(null);
    if (!otpMobile.trim()) {
      setError('Enter your mobile number first.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; sandbox_otp?: string }>(null, '/api/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ mobile: otpMobile.trim(), purpose }),
      });
      setOtpSent(true);
      setOtpVerified(false);
      if (res.sandbox_otp) {
        setSandboxOtp(res.sandbox_otp);
        setNotice(`Verification code sent. Sandbox OTP: ${res.sandbox_otp}`);
      } else {
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (purpose: 'register' | 'reset_password') => {
    setError(null);
    setLoading(true);
    try {
      await apiFetch(null, '/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ mobile: otpMobile.trim(), otp: otpCode.trim(), purpose }),
      });
      setOtpVerified(true);
      setNotice('Mobile number verified.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>(null, '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password: loginPassword, role: portal }),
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
      fd.append('mobile', otpMobile.trim());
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
      fd.append('mobile', otpMobile.trim());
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
        body: JSON.stringify({ mobile: otpMobile.trim(), otp: otpCode.trim(), new_password: newPassword }),
      });
      setNotice(res.message);
      setMode('login');
      setIdentifier(otpMobile.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const portalLabel =
    portal === 'customer' ? 'Customer Account' : portal === 'driver' ? 'Driver Partner' : 'Operations Admin';

  return (
    <div className="max-w-2xl mx-auto my-8 px-4">
      <div className="bg-white rounded-xl border border-slate-200 p-6 md:p-8 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-100">
          <div>
            <p className="text-xs font-medium text-amber-700">{portalLabel}</p>
            <h2 className="text-2xl font-bold text-slate-900 mt-0.5">
              {mode === 'login'
                ? 'Sign in to continue'
                : mode === 'register'
                  ? portal === 'driver'
                    ? 'Driver & Vehicle Registration'
                    : 'Create Customer Account'
                  : 'Reset Password'}
            </h2>
          </div>

          {portal !== 'admin' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
                Mobile Number or Email
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={portal === 'admin' ? 'admin@laytonstaxi.com' : '+1 555 010 2030'}
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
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

            {portal === 'admin' && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">Initial Admin Account:</span>{' '}
                  <span className="font-mono-num">admin@laytonstaxi.com</span> /{' '}
                  <span className="font-mono-num">Admin@123456</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIdentifier('admin@laytonstaxi.com');
                    setLoginPassword('Admin@123456');
                  }}
                  className="px-2.5 py-1 rounded-md border border-slate-300 bg-white font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  Fill Credentials
                </button>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  setMode('reset');
                  setError(null);
                  setNotice(null);
                }}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
              >
                Forgot password?
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-6 py-2.5 rounded-lg bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </div>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={handleResetPassword} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Registered Mobile Number</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={otpMobile}
                  onChange={(e) => setOtpMobile(e.target.value)}
                  placeholder="+1 555 010 2030"
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendOtp('reset_password')}
                  disabled={loading}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  Send OTP
                </button>
              </div>
              {sandboxOtp && (
                <p className="mt-1.5 text-xs text-amber-700 font-mono-num">
                  Sandbox verification code: {sandboxOtp}
                </p>
              )}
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
                className="px-6 py-2.5 rounded-lg bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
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
                  Mobile Verification (OTP Required)
                </span>
                {otpVerified && (
                  <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                  </span>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  value={otpMobile}
                  onChange={(e) => {
                    setOtpMobile(e.target.value);
                    setOtpVerified(false);
                  }}
                  placeholder="+1 555 234 5678"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendOtp('register')}
                  disabled={loading}
                  className="px-4 py-2 rounded-lg bg-amber-500 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer whitespace-nowrap"
                >
                  {otpSent ? 'Resend OTP' : 'Send OTP'}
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
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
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
                  1. Mobile OTP Verification
                </span>
                {otpVerified && (
                  <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                  </span>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  value={otpMobile}
                  onChange={(e) => {
                    setOtpMobile(e.target.value);
                    setOtpVerified(false);
                  }}
                  placeholder="+1 555 888 9900"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendOtp('register')}
                  disabled={loading}
                  className="px-4 py-2 rounded-lg bg-amber-500 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer whitespace-nowrap"
                >
                  {otpSent ? 'Resend OTP' : 'Send OTP'}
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
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-600" />
                  4. Required Driver Documents (JPG, PNG, PDF)
                </h3>
                <span className="text-xs text-slate-500">Admin approval required</span>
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
              disabled={loading}
              className="w-full py-3 rounded-lg bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Submitting Application...' : 'Submit Driver Application for Approval'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
