"""Read-only checks for Markdown plan files and a current pointer; stdlib only."""
import argparse
import copy
import json
import ntpath
import re
import sys
from pathlib import Path
from urllib.parse import unquote

STATES = {'pending', 'in_progress', 'waiting', 'review', 'unverified', 'done', 'cancelled'}
HEADINGS = ('부모 계획', '목표', '범위·비범위', '입력·미결정·차단', '선행조건',
            '직접 자식', '완료기준', '실제 근거', '자체 완료 검토', '다음 행동')
LINK = re.compile(r'\[[^\]\r\n]*\]\(([^)\r\n]+)\)')
START, END = '<!-- plan-meta:start -->', '<!-- plan-meta:end -->'
FENCE = chr(96) * 3


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('E_META: duplicate key ' + key)
        result[key] = value
    return result


def target(raw, source, boundary):
    raw = unquote(raw.strip().strip('<>')).replace('\\', '/')
    if not raw or ntpath.splitdrive(raw)[0] or raw.startswith('/') or re.match(r'^[a-zA-Z][\w+.-]*:', raw) or '#' in raw or '?' in raw:
        raise ValueError('E_PATH: relative file path required')
    path = (source.parent / raw).resolve()
    if not path.is_relative_to(boundary.resolve()):
        raise ValueError('E_PATH: target escapes allowed directory')
    return path


def parse_plan(text, path, plans, workspace):
    if text.count(START) != 1 or text.count(END) != 1:
        raise ValueError('E_META: exactly one metadata block required')
    body = text.split(START, 1)[1].split(END, 1)[0]
    match = re.fullmatch(r'\s*' + FENCE + r'json\s*\n(.*?)\n' + FENCE + r'\s*', body, re.S)
    if not match:
        raise ValueError('E_META: one JSON fence required')
    meta = json.loads(match.group(1), object_pairs_hook=unique_object)
    if not isinstance(meta, dict) or meta.get('schema_version') != 1 or not isinstance(meta.get('id'), str) or not meta['id']:
        raise ValueError('E_META: schema_version and ID required')
    if meta.get('kind') not in {'plan', 'task'} or meta.get('status') not in STATES:
        raise ValueError('E_META: invalid kind/status')
    if not re.search(r'^# ' + re.escape(meta['id']) + r' — \S.+$', text, re.M):
        raise ValueError('E_META: meaningful title and matching ID required')
    sections = {}
    for item in re.finditer(r'^## ([^\r\n]+)\r?\n(.*?)(?=^## |\Z)', text, re.M | re.S):
        if item[1] in sections:
            raise ValueError('E_SECTION: duplicate section')
        sections[item[1]] = item[2].strip()
    if any(not sections.get(h) for h in HEADINGS):
        raise ValueError('E_SECTION: required plan sections missing')
    parent_links = LINK.findall(sections['부모 계획'])
    if len(parent_links) > 1:
        raise ValueError('E_PARENT: at most one parent')
    parent = target(parent_links[0], path, plans) if parent_links else None
    if parent is None and sections['부모 계획'] != '- 없음 (루트)':
        raise ValueError('E_PARENT: explicit root declaration required')
    children = []
    for line in sections['직접 자식'].splitlines():
        found = re.fullmatch(r'- (필수|선택): \[[^\]]+\]\(([^)]+)\)', line.strip())
        if found:
            children.append((target(found[2], path, plans), found[1] == '필수'))
        elif LINK.search(line):
            raise ValueError('E_CHILD: explicit required/optional child link required')
    deps = [target(x, path, plans) for x in LINK.findall(sections['선행조건'])]
    links = []
    for raw in LINK.findall(text):
        if re.match(r'^https?://', raw):
            continue
        links.append(target(raw, path, workspace))
    if 'claimed_by' in meta and (not isinstance(meta['claimed_by'], str) or not re.fullmatch(r'[a-z0-9-]+', meta['claimed_by'])):
        raise ValueError('E_META: claimed_by must be a lane name')
    touches = meta.get('touches', [])
    if not isinstance(touches, list) or any(not isinstance(t, str) or not t or t.startswith('/') or '\\' in t for t in touches):
        raise ValueError('E_META: touches must be a list of repo-relative paths')
    decisions = meta.get('blocked_by', [])
    if not isinstance(decisions, list):
        raise ValueError('E_DECISION: list required')
    for d in decisions:
        if not isinstance(d, dict) or not d.get('key') or not isinstance(d.get('blocking'), bool) or d.get('status') not in {'pending', 'resolved'}:
            raise ValueError('E_DECISION: invalid decision')
        if d['status'] == 'resolved' and not d.get('evidence'):
            raise ValueError('E_DECISION: resolved requires evidence')
    return {'path': path, 'meta': meta, 'sections': sections, 'parent': parent,
            'children': children, 'deps': deps, 'links': links}


def pointer(text, current_file, plans):
    found = re.fullmatch(r'\s*\[현재 계획\]\(([^)\r\n]+)\)\s*', text)
    if not found:
        raise ValueError('E_CURRENT: exactly one pointer link required')
    return target(found[1], current_file, plans)


def chain(path, nodes):
    result, seen = [], set()
    while path is not None:
        if path in seen or path not in nodes:
            return []
        seen.add(path)
        result.append(path)
        path = nodes[path]['parent']
    return result[::-1]


def blocked(path, nodes):
    reasons = []
    for item in chain(path, nodes):
        n = nodes[item]
        reasons.extend('dependency ' + str(p.name) for p in n['deps']
                       if p not in nodes or nodes[p]['meta']['status'] != 'done')
        reasons.extend('decision ' + d['key'] for d in n['meta'].get('blocked_by', [])
                       if d['blocking'] and d['status'] != 'resolved')
    return reasons


def validate(nodes, current):
    errors = []
    def fail(code, detail):
        errors.append(code + ': ' + detail)
    ids = [n['meta']['id'] for n in nodes.values()]
    if len(ids) != len(set(ids)):
        fail('E_ID', 'duplicate ID')
    roots = [p for p, n in nodes.items() if n['parent'] is None]
    if len(roots) != 1:
        fail('E_ROOT', 'one root required')
    if current not in nodes:
        fail('E_CURRENT', 'pointer does not identify a plan')
    for p, n in nodes.items():
        m, label = n['meta'], p.name
        if m.get('status') not in STATES:
            fail('E_META', label)
        lineage = chain(p, nodes)
        if not lineage:
            fail('E_CYCLE_OR_PARENT', label)
        elif len(roots) == 1 and lineage[0] != roots[0]:
            fail('E_ROOT', label)
        parent = n['parent']
        if parent is not None and (parent not in nodes or p not in [x for x, _ in nodes[parent]['children']]):
            fail('E_PARENT', label)
        if len(n['children']) != len(set(x for x, _ in n['children'])):
            fail('E_CHILD', 'duplicate child ' + label)
        if n['children'] and m['kind'] != 'plan':
            fail('E_CHILD', 'task has children ' + label)
        for child, _ in n['children']:
            if child not in nodes or nodes[child]['parent'] != p:
                fail('E_CHILD', label + ' -> ' + child.name)
        for link in n['links']:
            if not link.is_file():
                fail('E_LINK', label + ' -> ' + link.name)
        for dep in n['deps']:
            if dep not in nodes or dep == p:
                fail('E_DEPENDENCY', label)
        if m['kind'] == 'task' and m['status'] in {'in_progress', 'done'}:
            if m.get('size') != 'small':
                fail('E_TASK_SIZE', label)
            if blocked(p, nodes):
                fail('E_BLOCKED_EXECUTION', label)
            if m['status'] == 'in_progress' and any(nodes[a]['meta']['status'] in {'waiting', 'unverified', 'cancelled'} for a in lineage[:-1]):
                fail('E_ANCESTOR_STATE', label)
        if m['status'] in {'waiting', 'unverified', 'cancelled'} and not n['sections']['입력·미결정·차단']:
            fail('E_REASON', label)
        if m.get('claimed_by') and n['children']:
            fail('E_CLAIM', 'only leaf plans can be claimed ' + label)
        if m['status'] == 'done':
            if any(c not in nodes or nodes[c]['meta']['status'] != 'done' for c, required in n['children'] if required):
                fail('E_PARENT_INCOMPLETE', label)
            evidence, review = n['sections']['실제 근거'], n['sections']['자체 완료 검토']
            if m.get('verification') != 'passed' or not LINK.search(evidence) or '아직' in evidence or review.startswith('아직'):
                fail('E_DONE_EVIDENCE', label)
    for start in nodes:
        stack, active, visited = [(start, False)], set(), set()
        while stack:
            p, leaving = stack.pop()
            if leaving:
                active.discard(p)
                visited.add(p)
                continue
            if p in active:
                fail('E_DEPENDENCY_CYCLE', start.name)
                break
            if p not in nodes or p in visited:
                continue
            active.add(p)
            stack.append((p, True))
            stack.extend((d, False) for d in nodes[p]['deps'])
    return errors


def load_project(current_file):
    current_file = current_file.resolve()
    plans, workspace = current_file.parent / 'plans', current_file.parent.parent
    current = pointer(current_file.read_text(encoding='utf-8-sig'), current_file, plans)
    nodes = {}
    for p in sorted(plans.rglob('*.md')):
        resolved = p.resolve()
        if not resolved.is_relative_to(plans.resolve()):
            raise ValueError('E_PATH: plan escapes directory')
        nodes[resolved] = parse_plan(p.read_text(encoding='utf-8-sig'), resolved, plans, workspace)
    return nodes, current, plans, workspace


ACTIVE = {'in_progress', 'review', 'waiting', 'unverified'}
LANE_FIELD = re.compile(r'^- ([^:\r\n]+):[ \t]*(.*)$', re.M)


def overlaps(a, b):
    a, b = a.strip('/'), b.strip('/')
    return a == b or a.startswith(b + '/') or b.startswith(a + '/')


def touch_overlap(left, right):
    return sorted({x for x in left for y in right if overlaps(x, y)})


def ready_list(nodes):
    """Leaves nobody claimed whose dependencies and blocking decisions are cleared."""
    claimed = [(p, n) for p, n in nodes.items() if n['meta'].get('claimed_by') and n['meta']['status'] in ACTIVE | {'pending'}]
    rows = []
    for p, n in nodes.items():
        m = n['meta']
        if n['children'] or m['status'] != 'pending' or m.get('claimed_by') or blocked(p, nodes):
            continue
        lineage = chain(p, nodes)
        if any(nodes[a]['meta']['status'] in {'waiting', 'unverified', 'cancelled', 'done'} for a in lineage[:-1]):
            continue
        note = '분해 필요' if m['kind'] == 'plan' else '실행 후보'
        clashes = []
        for q, o in claimed:
            hit = touch_overlap(m.get('touches', []), o['meta'].get('touches', []))
            if hit:
                clashes.append(o['meta']['claimed_by'] + '(' + ', '.join(hit) + ')')
        rows.append((m['id'], p, note, clashes))
    return sorted(rows, key=lambda r: [(0, int(x), '') if x.isdigit() else (1, 0, x) for x in r[0].split('.')])


def load_lanes(lanes_dir, plans):
    lanes = {}
    if not lanes_dir.is_dir():
        return lanes
    for f in sorted(lanes_dir.glob('*.md')):
        if f.name == 'conductor.md':
            continue
        if not re.fullmatch(r'[a-z0-9-]+', f.stem):
            raise ValueError('E_LANE: lane file name must be a lane name ' + f.name)
        fields = {k.strip(): v.strip() for k, v in LANE_FIELD.findall(f.read_text(encoding='utf-8-sig'))}
        links = LINK.findall(fields.get('계획', ''))
        if len(links) != 1:
            raise ValueError('E_LANE: one 계획 link required in ' + f.name)
        touches = [t.strip() for t in fields.get('touches', '').split(',') if t.strip()]
        lanes[f.stem] = {'file': f, 'plan': target(links[0], f, plans), 'touches': touches,
                         'state': fields.get('상태', ''), 'ai': fields.get('맡은 AI', '')}
    return lanes


def check_lanes(nodes, lanes):
    errors = []
    open_lanes = {k: v for k, v in lanes.items() if 'merge 완료' not in v['state'] and '닫음' not in v['state']}
    for name, lane in open_lanes.items():
        node = nodes.get(lane['plan'])
        if node is None:
            errors.append('E_LANE: ' + name + ' plan link does not identify a plan')
            continue
        if node['meta'].get('claimed_by') != name:
            errors.append('E_LANE: ' + name + ' plan ' + node['meta']['id'] + ' is not claimed_by ' + name)
        if sorted(node['meta'].get('touches', [])) != sorted(lane['touches']):
            errors.append('E_LANE: ' + name + ' touches differ from plan ' + node['meta']['id'])
    for p, n in nodes.items():
        owner = n['meta'].get('claimed_by')
        if owner and n['meta']['status'] != 'done' and (owner not in open_lanes or open_lanes[owner]['plan'] != p):
            errors.append('E_LANE: ' + n['meta']['id'] + ' claimed_by ' + owner + ' has no open lane file')
    names = sorted(open_lanes)
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            hit = touch_overlap(open_lanes[a]['touches'], open_lanes[b]['touches'])
            if hit:
                errors.append('E_LANE_OVERLAP: ' + a + ' / ' + b + ' -> ' + ', '.join(hit))
    return errors


def self_check(nodes, current, plans, workspace):
    cases = []
    by_id = {n['meta']['id']: p for p, n in nodes.items()}
    root, migration = by_id['ROOT'], by_id['MIGRATION']
    task, sibling = by_id['MIGRATION.2'], by_id['MIGRATION.3']
    def case(name, code, change):
        sample = copy.deepcopy(nodes)
        change(sample)
        errors = validate(sample, current)
        if not any(e.startswith(code + ':') for e in errors):
            raise ValueError('SELF_CHECK_FAIL: ' + name)
        cases.append(name)
    case('missing child', 'E_CHILD', lambda s: s[root]['children'].append((plans / 'missing.md', True)))
    case('parent backlink', 'E_PARENT', lambda s: s[root].update(children=[]))
    case('parent cycle', 'E_CYCLE_OR_PARENT', lambda s: s[root].update(parent=migration))
    case('dependency cycle', 'E_DEPENDENCY_CYCLE', lambda s: (s[task].update(deps=[sibling]), s[sibling].update(deps=[task])))
    case('unfinished required child', 'E_PARENT_INCOMPLETE', lambda s: s[root]['meta'].update(status='done', verification='passed'))
    case('failed verification', 'E_DONE_EVIDENCE', lambda s: s[task]['meta'].update(status='done', verification='failed'))
    case('blocked execution', 'E_BLOCKED_EXECUTION', lambda s: (s[task]['meta'].update(status='in_progress', size='small'), s[task].update(deps=[by_id['ROOT0.1']])))
    case('broken artifact link', 'E_LINK', lambda s: s[task]['links'].append(plans / 'missing.md'))
    case('claimed plan with children', 'E_CLAIM', lambda s: s[root]['meta'].update(claimed_by='a'))
    if not (overlaps('be/src/a', 'be/src/a/b') and not overlaps('be/src/a', 'be/src/ab')):
        raise ValueError('SELF_CHECK_FAIL: touches overlap')
    cases.append('touches overlap')
    sample = copy.deepcopy(nodes)
    sample[task]['meta'].update(status='in_progress', size='small', claimed_by='a', touches=['be/x'])
    sample[sibling]['meta'].update(claimed_by='b', touches=['be/x/y'])
    lane_cases = {'a': {'plan': task, 'touches': ['be/x'], 'state': '작업 중'},
                  'b': {'plan': sibling, 'touches': ['be/x/y'], 'state': '작업 중'}}
    lane_errors = check_lanes(sample, lane_cases)
    if not any(e.startswith('E_LANE_OVERLAP:') for e in lane_errors):
        raise ValueError('SELF_CHECK_FAIL: lane overlap')
    cases.append('lane overlap')
    if not any('has no open lane file' in e for e in check_lanes(sample, {})):
        raise ValueError('SELF_CHECK_FAIL: orphan claim')
    cases.append('orphan claim')
    if not any(e.startswith('E_CURRENT:') for e in validate(nodes, plans / 'missing.md')):
        raise ValueError('SELF_CHECK_FAIL: current pointer')
    cases.append('current pointer')
    for name, action in (
        ('path escape', lambda: target('../outside.md', root, plans)),
        ('absolute path', lambda: target('C:/outside.md', root, plans)),
        ('multiple pointer lines', lambda: pointer('[현재 계획](' + root.relative_to(plans.parent).as_posix() + ')\n[현재 계획](' + by_id['ROOT0'].relative_to(plans.parent).as_posix() + ')', plans.parent / 'current.md', plans))):
        try:
            action()
        except ValueError:
            cases.append(name)
        else:
            raise ValueError('SELF_CHECK_FAIL: ' + name)
    print('SELF_CHECK: ' + str(len(cases)) + ' in-memory cases passed; no fixtures or files written')


def readiness(path, nodes):
    n, status = nodes[path], nodes[path]['meta']['status']
    if status == 'done':
        return '완료; 이번 범위 인계. 다음 실행은 최신 지시·승인 범위를 대조한다.'
    if status in {'waiting', 'unverified', 'cancelled'} or blocked(path, nodes):
        return '대기; 해당 파일의 입력·미결정·차단과 실제 근거를 확인한다.'
    if n['meta']['kind'] == 'plan':
        return '필요한 현재 자식 선택/분해 또는 부모 자체 통합 검토'
    return '실행 가능 후보; 크기·입력·업무 판단·승인 진위는 별도 평가'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('current', type=Path)
    parser.add_argument('--outline', action='store_true')
    parser.add_argument('--self-check', action='store_true')
    parser.add_argument('--ready', action='store_true')
    parser.add_argument('--lanes', action='store_true')
    args = parser.parse_args()
    try:
        nodes, current, plans, workspace = load_project(args.current)
        errors = validate(nodes, current)
        lanes_dir = args.current.resolve().parent / 'lanes'
        lanes = load_lanes(lanes_dir, plans) if args.lanes or args.ready else {}
        if args.lanes:
            errors += check_lanes(nodes, lanes)
        if errors:
            print('\n'.join(errors))
            return 1
        print('OK: ' + str(len(nodes)) + ' plan files; structural checks only; no files changed')
        if args.self_check:
            self_check(nodes, current, plans, workspace)
        if args.lanes:
            conductor = lanes_dir / 'conductor.md'
            text = conductor.read_text(encoding='utf-8-sig') if conductor.is_file() else ''
            holder = re.search(r'^- 지휘:[ \t]*(.*)$', text, re.M)
            print('CONDUCTOR: ' + (holder[1].strip() if holder and holder[1].strip() else '없음'))
            for name, lane in lanes.items():
                plan_id = nodes[lane['plan']]['meta']['id'] if lane['plan'] in nodes else '?'
                print('LANE ' + name + ': ' + plan_id + ' / ' + (lane['ai'] or '?') + ' / ' + (lane['state'] or '?') + ' / touches ' + (', '.join(lane['touches']) or '없음'))
        if args.ready:
            for plan_id, p, note, clashes in ready_list(nodes):
                print('READY ' + plan_id + ' / ' + p.relative_to(plans).as_posix() + ' / ' + note + ('' if not clashes else ' / 겹침: ' + '; '.join(clashes)))
        if args.outline:
            print('CURRENT: ' + ' -> '.join(nodes[p]['meta']['id'] for p in chain(current, nodes)))
            print('READINESS: ' + readiness(current, nodes))
            root = chain(current, nodes)[0]
            stack = [(root, 0)]
            while stack:
                p, depth = stack.pop()
                n = nodes[p]
                print('  ' * depth + n['meta']['id'] + ' ' + n['meta']['status'] + ' / ' + p.relative_to(plans).as_posix())
                stack.extend((c, depth + 1) for c, _ in reversed(n['children']))
        return 0
    except (OSError, ValueError, TypeError, KeyError) as exc:
        print('E_INPUT: ' + str(exc))
        return 1


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    raise SystemExit(main())
