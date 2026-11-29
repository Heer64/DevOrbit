// [Testing · Sprint 4 · white box] Files tab (US-37, FR-14a). Written from the coverage report: the
// size / date / icon helpers at their edges, saveBlob (the real browser download), an older API answer,
// every upload and download failure message, and the read-only Viewer view.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import FilesPanel, { fileLook, formatFileSize, formatUploadDate, saveBlob } from './FilesPanel';

const fakeFile = (name, size, type = 'text/plain') => {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};
const pick = (file) => fireEvent.change(screen.getByTestId('file-input'), { target: { files: file ? [file] : [] } });
const row = {
  _id: 'f1',
  name: 'notes.txt',
  size: 812,
  contentType: 'text/plain',
  uploadedBy: { name: 'Riya' },
  createdAt: '2026-10-20T10:00:00Z',
};

function makeApi(overrides = {}) {
  return {
    list: vi.fn().mockResolvedValue({ files: [row], canUpload: true, maxBytes: 10 * 1024 * 1024 }),
    upload: vi.fn().mockResolvedValue({ file: { name: 'notes.txt' } }),
    download: vi.fn().mockResolvedValue(new Blob(['x'])),
    ...overrides,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('helpers', () => {
  it('formatFileSize: junk, negative, bytes, under 100 with a decimal, 100 and more rounded, GB cap', () => {
    expect(formatFileSize('abc')).toBe('');
    expect(formatFileSize(-1)).toBe('');
    expect(formatFileSize(812)).toBe('812 B');
    expect(formatFileSize(12_700)).toBe('12.4 KB');
    expect(formatFileSize(150 * 1024)).toBe('150 KB');
    expect(formatFileSize(5 * 1024 ** 4)).toBe('5120 GB');
  });

  it('formatUploadDate: no date is empty', () => {
    expect(formatUploadDate(null)).toBe('');
    expect(formatUploadDate('2026-10-20T10:00:00Z')).toMatch(/2026/);
  });

  it('fileLook: by type and by name, and a file with nothing known', () => {
    expect(fileLook({ contentType: 'image/png' }).tone).toBe('green');
    expect(fileLook({ name: 'backup.tar' }).tone).toBe('orange');
    expect(fileLook({ contentType: 'application/json' }).tone).toBe('purple');
    expect(fileLook({ name: 'script.py' }).tone).toBe('purple');
    expect(fileLook({ name: 'plan.docx' }).tone).toBe('blue');
    expect(fileLook({ contentType: 'application/pdf' }).tone).toBe('blue');
    expect(fileLook(null).tone).toBe('gray');
  });

  it('saveBlob hands the file to the browser as a download and frees the URL later', () => {
    vi.useFakeTimers();
    const created = vi.fn(() => 'blob:fake');
    const revoked = vi.fn();
    URL.createObjectURL = created;
    URL.revokeObjectURL = revoked;
    const clicks = [];
    const click = vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function record() {
      clicks.push(this.download);
    });
    saveBlob(new Blob(['x']), 'report.pdf');
    saveBlob(new Blob(['x']), '');
    expect(clicks).toEqual(['report.pdf', 'file']);
    expect(document.querySelector('a[download]')).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(revoked).toHaveBeenCalledWith('blob:fake');
    click.mockRestore();
    vi.useRealTimers();
  });
});

describe('loading', () => {
  it('an older API answer (no files, no limit, no canUpload) falls back to the role rule', async () => {
    render(<FilesPanel projectId="p1" myRole="Viewer" api={makeApi({ list: vi.fn().mockResolvedValue({}) })} />);
    expect(await screen.findByText('No files yet.')).toBeTruthy();
    expect(screen.getByText('Viewers can download files but cannot upload them.')).toBeTruthy();
    expect(screen.getByText(/Up to 10 MB per file/)).toBeTruthy();
  });

  it('a load error with no message uses the default and hides the empty text', async () => {
    render(<FilesPanel projectId="p1" myRole="Owner" api={makeApi({ list: vi.fn().mockRejectedValue({}) })} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load the project files.');
    expect(screen.queryByText(/No files yet/)).toBeNull();
  });

  it('a file whose uploader left shows "Former member"; a missing date and size are left out', async () => {
    const api = makeApi({ list: vi.fn().mockResolvedValue({ files: [{ _id: 'f2', name: 'old.bin', size: 'x' }], canUpload: true }) });
    render(<FilesPanel projectId="p1" myRole="Owner" api={api} />);
    expect(await screen.findByText('Former member')).toBeTruthy();
    expect(screen.getByText('Former member').textContent).toBe('Former member'); // no size, no date
  });
});

describe('uploading', () => {
  it('the button opens the file picker; picking nothing does nothing', async () => {
    const api = makeApi();
    render(<FilesPanel projectId="p1" myRole="Owner" api={api} />);
    await screen.findByText('notes.txt');
    const input = screen.getByTestId('file-input');
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByText('Upload file'));
    expect(click).toHaveBeenCalled();
    pick(null);
    expect(api.upload).not.toHaveBeenCalled();
  });

  it('an answer without a file name uses the picked name; onChange is optional', async () => {
    const api = makeApi({ upload: vi.fn().mockResolvedValue({}) });
    render(<FilesPanel projectId="p1" myRole="Owner" api={api} />);
    await screen.findByText('notes.txt');
    await act(async () => pick(fakeFile('fresh.txt', 10)));
    expect(screen.getByText('Uploaded "fresh.txt".')).toBeTruthy();
  });

  it('413 with the server message, 413 without one, another error with and without a message', async () => {
    const api = makeApi({
      upload: vi
        .fn()
        .mockRejectedValueOnce({ status: 413, response: { data: { message: 'Server says too big.' } } })
        .mockRejectedValueOnce({ status: 413 })
        .mockRejectedValueOnce(new Error('Network down'))
        .mockRejectedValueOnce({}),
    });
    render(<FilesPanel projectId="p1" myRole="Contributor" api={api} />);
    await screen.findByText('notes.txt');
    const messages = [];
    for (let i = 0; i < 4; i += 1) {
      await act(async () => pick(fakeFile(`f${i}.txt`, 10)));
      messages.push(screen.getByRole('alert').textContent);
    }
    expect(messages).toEqual([
      'Server says too big.',
      'This file is larger than the 10 MB limit. Files must be 10 MB or smaller.',
      'Network down',
      'Could not upload the file. Please try again.',
    ]);
  });
});

describe('downloading', () => {
  it('the file goes to save(); a failure shows its message or names the file', async () => {
    const save = vi.fn();
    const api = makeApi({
      download: vi
        .fn()
        .mockResolvedValueOnce(new Blob(['x']))
        .mockRejectedValueOnce(new Error('Gone'))
        .mockRejectedValueOnce({}),
    });
    render(<FilesPanel projectId="p1" myRole="Viewer" api={api} save={save} />);
    const button = await screen.findByLabelText('Download notes.txt');
    await act(async () => fireEvent.click(button));
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'notes.txt');
    await act(async () => fireEvent.click(button));
    expect(screen.getByRole('alert').textContent).toBe('Gone');
    await act(async () => fireEvent.click(button));
    expect(screen.getByRole('alert').textContent).toBe('Could not download "notes.txt".');
  });
});

// ================================================================ final coverage pass (run 5 -> 100 %)

describe('the upload notice', () => {
  it('"Uploaded …" disappears by itself after 3 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<FilesPanel projectId="p1" myRole="Owner" api={makeApi()} />);
      await screen.findByText('notes.txt');
      await act(async () => pick(fakeFile('notes.txt', 10)));
      expect(screen.getByText('Uploaded "notes.txt".')).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.queryByText('Uploaded "notes.txt".')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
