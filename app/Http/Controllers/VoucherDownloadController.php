<?php

namespace App\Http\Controllers;

use App\ActivityRecorder;
use App\VoucherBatch;
use App\VoucherZip;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

class VoucherDownloadController extends Controller
{
    public function review(Request $request): JsonResponse
    {
        $batch = VoucherBatch::fromRequest($request);

        return response()->json([
            'count' => count($batch->records),
            'bytes' => array_sum(array_column($batch->files, 'size')),
            'records' => $batch->records,
            'snapshot' => $batch->snapshot,
        ])->header('Cache-Control', 'private, no-store');
    }

    public function archive(Request $request, ActivityRecorder $recorder, VoucherZip $zip): StreamedResponse
    {
        $batch = VoucherBatch::fromRequest($request);
        $batch->verifyReview($request);
        $recorder->archive($request->user(), count($batch->records), $batch->label);

        return response()->streamDownload(function () use ($batch, $zip): void {
            $zip->stream($batch->files);
        }, "Vouchers-{$batch->label}.zip", [
            'Content-Type' => 'application/zip',
            'Content-Length' => (string) $zip->length($batch->files),
            'Cache-Control' => 'private, no-store',
        ]);
    }
}
