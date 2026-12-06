import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { getShell, hasFeature, openExternal } from '../src/shell';
import { ResetPage } from '../reset/ResetPage';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';

afterEach(() => {
  delete window.wccmShell;
});

describe('진입 화면', () => {
  it('업무 앱이 첫 화면을 그린다', async () => {
    server.use(
      http.get('http://wccm.test/api/v1/setup', () => HttpResponse.json({ installed: false })),
    );
    render(<App initialPath="/" />);
    expect(
      await screen.findByRole('heading', { name: '처음 설정: 관리자 계정 만들기' }),
    ).toBeDefined();
  });

  it('비밀번호 정하기 화면이 따로 그려진다', () => {
    render(<ResetPage />);
    expect(screen.getByRole('heading', { name: '관리자 새 비밀번호 정하기' })).toBeDefined();
  });
});

describe('껍데기 기능 감싸기', () => {
  it('껍데기가 없으면 아무것도 하지 않는다', () => {
    expect(getShell()).toBeNull();
    expect(hasFeature('open-external')).toBe(false);
    expect(openExternal('https://example.com')).toBe(false);
  });

  it('https 주소만 기본 브라우저로 연다', () => {
    const opened: string[] = [];
    window.wccmShell = {
      version: '1.0.0',
      features: ['open-external'],
      openExternal: (url) => opened.push(url),
    };
    expect(openExternal('http://example.com')).toBe(false);
    expect(openExternal('https://example.com')).toBe(true);
    expect(opened).toEqual(['https://example.com']);
  });

  it('기능 이름이 없으면 열지 않는다', () => {
    window.wccmShell = { version: '1.0.0', features: [], openExternal: () => undefined };
    expect(openExternal('https://example.com')).toBe(false);
  });
});
