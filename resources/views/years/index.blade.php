@extends('layouts.app')
@section('title', 'Years')
@section('content')
<section class="years-workspace" aria-labelledby="years-heading">
    <header class="voucher-library-heading">
        <div>
            <div class="workspace-title"><h1 id="years-heading">Years</h1>@include('layouts.harbor-chart', ['section' => 'years'])</div>
            <p class="muted">Choose a year to see its vouchers.</p>
        </div>
        @can('manage-vouchers')
            <a class="button secondary" href="{{ route('years.create') }}">New year</a>
        @endcan
    </header>
    @if ($years->isNotEmpty())
        <ul class="panel year-list">
            @foreach ($years as $year)
                <li><a href="{{ route('vouchers.index', ['year' => $year]) }}">
                    <strong>{{ $year }}</strong><span>View vouchers <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span>
                </a></li>
            @endforeach
        </ul>
    @else
        <div class="panel years-empty"><h2>No year folders yet</h2><p class="muted">Year folders will appear here when an administrator creates them.</p></div>
    @endif
</section>
@endsection
