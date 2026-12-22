import { File } from 'expo-file-system'

// Lowercase hex SHA-256 of a file's raw bytes — matches the server's
// hex.EncodeToString(sha256(file)). The native digest streams the file in 64KB
// chunks: reading a bundle whole (as base64) does not fit in the heap of a
// low-memory Android device and fails with an OutOfMemoryError.
export async function sha256HexOfFile(uri: string): Promise<string> {
    return new File(uri).digest('SHA-256')
}
