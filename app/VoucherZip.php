<?php

namespace App;

use RuntimeException;

/**
 * Stream already-compressed PDFs as stored ZIP entries. Each PDF is below 4 GiB,
 * but a full year can require ZIP64 offsets. Only directory metadata is buffered.
 */
final class VoucherZip
{
    private const FLAGS = 0x0808; // UTF-8 names and trailing CRC/size descriptors.

    /** @param list<array{name:string,size:int}> $files */
    public function length(array $files): int
    {
        $offset = $directory = 0;
        foreach ($files as $file) {
            $nameLength = strlen($file['name']);
            $directory += 46 + $nameLength + ($offset >= 0xFFFFFFFF ? 12 : 0);
            $offset += 30 + $nameLength + $file['size'] + 16;
        }
        $zip64 = $offset >= 0xFFFFFFFF || count($files) >= 0xFFFF || $directory >= 0xFFFFFFFF;

        return $offset + $directory + ($zip64 ? 76 : 0) + 22;
    }

    /** @param list<array{path:string,name:string,size:int,modified:int}> $files */
    public function stream(array $files): void
    {
        $lastReset = time();
        $offset = 0;
        $directory = '';
        foreach ($files as $file) {
            $name = $file['name'];
            $size = $file['size'];
            $date = getdate($file['modified']);
            $timeBits = ($date['hours'] << 11) | ($date['minutes'] << 5) | ($date['seconds'] >> 1);
            $dateBits = ((max(1980, $date['year']) - 1980) << 9) | ($date['mon'] << 5) | $date['mday'];
            $zip64 = $offset >= 0xFFFFFFFF;
            $version = $zip64 ? 45 : 20;
            $input = fopen($file['path'], 'rb');
            if (! $input) {
                throw new RuntimeException('Unable to open a reviewed PDF.');
            }
            try {
                $stat = fstat($input);
                if (! $stat || $stat['size'] !== $size || $stat['mtime'] !== $file['modified']) {
                    throw new RuntimeException('A PDF changed during download.');
                }
                echo pack('VvvvvvVVVvv', 0x04034B50, $version, self::FLAGS, 0, $timeBits, $dateBits, 0, 0, 0, strlen($name), 0), $name;
                $hash = hash_init('crc32b');
                $remaining = $size;
                while ($remaining > 0) {
                    $chunk = fread($input, min(1048576, $remaining));
                    if ($chunk === false || $chunk === '') {
                        throw new RuntimeException('A PDF could not be read completely.');
                    }
                    if (time() - $lastReset >= 30 && function_exists('set_time_limit')) {
                        set_time_limit(300);
                        $lastReset = time();
                    }
                    hash_update($hash, $chunk);
                    echo $chunk;
                    $remaining -= strlen($chunk);
                }
                $crc = (int) hexdec(hash_final($hash));
                echo pack('VVVV', 0x08074B50, $crc, $size, $size);
            } finally {
                fclose($input);
            }
            $extra = $zip64 ? pack('vvP', 1, 8, $offset) : '';
            $directory .= pack('VvvvvvvVVVvvvvvVV', 0x02014B50, 45, $version, self::FLAGS, 0, $timeBits, $dateBits,
                $crc, $size, $size, strlen($name), strlen($extra), 0, 0, 0, 0, min(0xFFFFFFFF, $offset)).$name.$extra;
            $offset += 30 + strlen($name) + $size + 16;
        }
        echo $directory;
        $count = count($files);
        $length = strlen($directory);
        if ($offset >= 0xFFFFFFFF || $count >= 0xFFFF || $length >= 0xFFFFFFFF) {
            echo pack('VPvvVVPPPP', 0x06064B50, 44, 45, 45, 0, 0, $count, $count, $length, $offset);
            echo pack('VVPV', 0x07064B50, 0, $offset + $length, 1);
        }
        echo pack('VvvvvVVv', 0x06054B50, 0, 0, min($count, 0xFFFF), min($count, 0xFFFF),
            min($length, 0xFFFFFFFF), min($offset, 0xFFFFFFFF), 0);
    }
}
