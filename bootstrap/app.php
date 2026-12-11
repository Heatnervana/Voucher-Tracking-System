<?php

use App\Http\Middleware\AddSecurityHeaders;
use App\Http\Middleware\AuditSecurityEvents;
use App\Http\Middleware\EnsurePasswordChanged;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->prepend(AddSecurityHeaders::class);
        $middleware->append(AuditSecurityEvents::class);
        $middleware->alias(['password.changed' => EnsurePasswordChanged::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->map(fn (LockTimeoutException $exception): Throwable => request()->routeIs('vouchers.amount-status')
            ? new ServiceUnavailableHttpException(5, 'Your session is busy. Amount updates will be checked again.', $exception)
            : $exception);
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
