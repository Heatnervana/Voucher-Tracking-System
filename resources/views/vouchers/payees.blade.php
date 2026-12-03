@extends('layouts.app')
@section('title', 'Payees')
@section('content')
<div class="page-heading">
    <h1>Payees</h1>
    <p class="muted">Choose a payee to view their vouchers.</p>
</div>
@fragment('payee-directory')
<div class="payee-directory" data-payee-directory>
    <form method="GET" action="{{ route('vouchers.payees') }}" class="payee-search" role="search" aria-label="Payee directory">
        <input type="search" name="q" value="{{ $term }}" maxlength="100" placeholder="Search payees" aria-label="Search payees">
        <button class="button secondary" type="submit">Search</button>
    </form>
    @if ($payees->isNotEmpty())
        <ul class="payee-list" aria-label="Payees and voucher counts">
            @foreach ($payees as $payee)
                <li><a href="{{ route('vouchers.index', ['payee' => $payee->payee]) }}">
                    <span>{{ $payee->payee }}</span>
                    <span class="payee-count">{{ number_format($payee->voucher_count) }}<span class="sr-only"> {{ $payee->voucher_count === 1 ? 'voucher' : 'vouchers' }}</span></span>
                </a></li>
            @endforeach
        </ul>
    @else
        <p class="payee-empty muted">{{ $term === '' ? 'No saved payees on this page.' : 'No payees match your search.' }}</p>
    @endif
    @if ($payees->previousPageUrl() || $payees->nextPageUrl())
        <nav class="payee-pagination" aria-label="Payee pages">
            @if ($payees->previousPageUrl())
                <a class="button secondary" href="{{ $payees->previousPageUrl() }}" data-payee-page>Previous</a>
            @endif
            @if ($payees->nextPageUrl())
                <a class="button secondary" href="{{ $payees->nextPageUrl() }}" data-payee-page>Next</a>
            @endif
        </nav>
    @endif
</div>
@endfragment
@endsection
