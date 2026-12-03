<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>@yield('title', 'Voucher Tracker') · PPA</title>
    <link rel="icon" type="image/x-icon" sizes="16x16 32x32 48x48 64x64" href="{{ asset('favicon.ico') }}?v=8a2a494d95a5">
    @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body class="office-workspace" @if (! auth()->user()->must_change_password) data-saved-amounts-url="{{ route('vouchers.amount-status') }}" @endif>
    <a class="skip-link" href="#main-content">Skip to content</a>
    <header class="topbar">
        <div class="workspace-brand">
        @if (! auth()->user()->must_change_password)
            <button class="workspace-menu-toggle" type="button" aria-label="Navigation" aria-expanded="false" aria-controls="workspace-navigation" data-navigation-toggle hidden>
                <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
            </button>
        @endif
        <a class="brand" href="{{ auth()->user()->must_change_password ? route('profile.edit') : route('vouchers.index') }}">
            <img class="ppa-logo" src="{{ asset('images/ppa-logo.png') }}" alt="" width="379" height="640">
            <span class="brand-copy">
                <strong class="product-title">Voucher Tracker</strong>
                <span class="agency-name">Philippine Ports Authority</span>
                <small>Port Management Office</small>
            </span>
        </a>
        </div>
        @auth
            <div class="account">
                @can('manage-vouchers')
                @if (! auth()->user()->must_change_password)
                    @php($notificationLabel = $notificationAmountCount === 0 ? 'No vouchers need an amount' : $notificationAmountCount.' '.($notificationAmountCount === 1 ? 'voucher needs' : 'vouchers need').' an amount')
                    @if ($notificationCategoryCount > 0)
                        @php($notificationLabel .= '; '.$notificationCategoryCount.' '.($notificationCategoryCount === 1 ? 'voucher needs' : 'vouchers need').' a category')
                    @endif
                    <a id="amount-notification" class="notification-bell" href="{{ $notificationCategoryCount > 0 ? route('vouchers.index', ['needs_review' => '1']) : route('vouchers.index', ['amount_status' => 'missing']) }}" data-review-url="{{ route('vouchers.index', ['needs_review' => '1']) }}" data-amount-review-url="{{ route('vouchers.index', ['amount_status' => 'missing']) }}" aria-label="Notifications: {{ $notificationLabel }}" title="{{ $notificationLabel }}">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>
                        @if ($notificationAmountCount + $notificationCategoryCount > 0)
                            <span class="notification-count" aria-hidden="true">{{ $notificationAmountCount + $notificationCategoryCount }}</span>
                        @endif
                    </a>
                @endif
                @endcan
                <a class="account-profile" href="{{ route('profile.edit') }}" aria-label="Profile for {{ auth()->user()->name }}">
                    <span class="account-avatar" aria-hidden="true">{{ mb_strtoupper(mb_substr(auth()->user()->name, 0, 1)) }}</span>
                    <span class="account-name">{{ auth()->user()->name }}</span>
                </a>
                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <button class="text-button">Sign out</button>
                </form>
            </div>
        @endauth
    </header>
    <div class="workspace @if (auth()->user()->must_change_password) workspace-standalone @endif">
        @if (! auth()->user()->must_change_password)
            <div class="workspace-nav-slot">
                <button class="workspace-rail-toggle" type="button" aria-label="Show navigation" title="Show navigation" aria-expanded="false" aria-controls="workspace-navigation" data-rail-toggle hidden>
                    <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14m4-10 3 3-3 3"/></svg>
                </button>
                <div class="workspace-nav-frame">
                    @include('layouts.navigation')
                </div>
            </div>
            @include('layouts.payee-picker')
        @endif
        <div class="workspace-content">
            <main id="main-content" class="page-wrap" tabindex="-1">
                @if (session('status')) <div class="notice success">{{ session('status') }}</div> @endif
                @if (session('upload_errors'))
                    <div class="notice error"><strong>Some files need attention</strong><ul>@foreach (session('upload_errors') as $error)<li>{{ $error }}</li>@endforeach</ul></div>
                @endif
                @if ($errors->any()) <div class="notice error"><strong>Please check the form.</strong><ul>@foreach ($errors->all() as $error)<li>{{ $error }}</li>@endforeach</ul></div> @endif
                @yield('content')
            </main>
            <footer>Philippine Ports Authority <span>·</span> Port Management Office</footer>
        </div>
    </div>
</body>
</html>
