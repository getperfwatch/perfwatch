<?php

namespace App\Http\Controllers;

use App\Support\Audit;
use App\Models\User;
use App\Support\Digest;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password as PasswordRule;
use Inertia\Inertia;

/**
 * Forgot password, with Laravel's password broker (single-use tokens in
 * password_reset_tokens, valid 60 minutes). Needs outgoing email. A reset
 * never signs anyone in, and two-factor still applies at the next sign-in.
 * Accounts that only used SSO can set a password this way too: that just adds
 * a second way in, for an email address they own.
 */
class PasswordResetController extends Controller
{
    public function showForgot()
    {
        abort_unless(Digest::mailReady(), 404);

        return Inertia::render('ForgotPassword');
    }

    public function sendLink(Request $request)
    {
        abort_unless(Digest::mailReady(), 404);
        $data = $request->validate(['email' => ['required', 'email', 'max:255']]);
        $email = strtolower($data['email']);

        // After the response is sent, so how long the page takes doesn't show whether the email has an account.
        app()->terminating(function () use ($email) {
            try {
                Password::sendResetLink(['email' => $email]);
            } catch (\Throwable $e) {
                report($e);
            }
        });

        // The same answer whether or not the account exists (or was emailed in the last minute).
        return back()->with('status', 'If that email belongs to an account, a link to reset the password is on its way. It works for 60 minutes.');
    }

    public function showReset(Request $request, string $token)
    {
        return Inertia::render('ResetPassword', [
            'token' => $token,
            'email' => (string) $request->query('email'),
            // Without mail, /forgot-password is off: only an admin can make a new link.
            'canResend' => Digest::mailReady(),
        ]);
    }

    public function reset(Request $request)
    {
        $data = $request->validate([
            'token' => ['required', 'string'],
            'email' => ['required', 'email'],
            'password' => ['required', 'confirmed', PasswordRule::min(10)],
        ]);
        $data['email'] = strtolower($data['email']);

        $status = Password::reset($data, function (User $user, string $password) {
            // The hash changes, so other browsers are signed out; the remember-me cookie goes too.
            $user->forceFill(['password' => $password, 'remember_token' => Str::random(60)])->save();
            event(new PasswordReset($user));
            Audit::record('auth.password_reset', $user);
        });

        if ($status !== Password::PASSWORD_RESET) {
            $next = Digest::mailReady() ? 'Ask for a new one.' : 'Ask an admin for a new one.';

            return back()->withErrors(['email' => 'That reset link has expired or was already used. '.$next])->onlyInput('email');
        }

        return redirect()->route('login')->with('status', 'Password changed. Sign in with your new password.');
    }
}
