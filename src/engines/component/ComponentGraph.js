'use strict';

class ComponentGraph {
    static plan(components, process = 'main') {
        const all = Array.isArray(components) ? components : [];
        const groups = new Map();
        for (const component of all) {
            const group = groups.get(component.id) || [];
            group.push(component);
            groups.set(component.id, group);
        }
        const selected = all.filter(component => component.process === process);
        const nodes = new Map(selected.map(component => [component.id, component]));
        const errors = new Map();
        for (const component of selected) {
            if (groups.get(component.id).length > 1) {
                errors.set(component.id, `Duplicate component id: ${component.id}`);
                continue;
            }
            for (const dependency of component.dependsOn || []) {
                const group = groups.get(dependency);
                if (!group) errors.set(component.id, `Missing dependency: ${dependency}`);
                else if (group.length > 1) errors.set(component.id, `Duplicate dependency: ${dependency}`);
                else if (group[0].process !== process) errors.set(component.id, `Cross-process dependency: ${dependency}`);
            }
        }
        const visited = new Set();
        const active = new Map();
        const stack = [];
        const visit = id => {
            if (active.has(id)) {
                const cycle = stack.slice(active.get(id));
                for (const member of cycle) errors.set(member, `Dependency cycle: ${cycle.concat(id).join(' -> ')}`);
                return;
            }
            if (visited.has(id)) return;
            active.set(id, stack.length);
            stack.push(id);
            for (const dependency of nodes.get(id).dependsOn || []) {
                if (nodes.has(dependency)) visit(dependency);
            }
            stack.pop();
            active.delete(id);
            visited.add(id);
        };
        for (const id of nodes.keys()) visit(id);
        let changed;
        do {
            changed = false;
            for (const [id, component] of nodes) {
                if (errors.has(id)) continue;
                const dependency = (component.dependsOn || []).find(value => errors.has(value));
                if (dependency !== undefined) {
                    errors.set(id, `Blocked by dependency: ${dependency}`);
                    changed = true;
                }
            }
        } while (changed);
        const ordered = [];
        const emitted = new Set();
        const emit = id => {
            if (errors.has(id) || emitted.has(id)) return;
            emitted.add(id);
            const component = nodes.get(id);
            for (const dependency of component.dependsOn || []) emit(dependency);
            ordered.push(component);
        };
        for (const id of nodes.keys()) emit(id);
        return { ordered, issues: [...errors].map(([id, error]) => ({ id, error })) };
    }

    static validate(components) {
        return ['main', 'renderer'].flatMap(process =>
            ComponentGraph.plan(components, process).issues.map(issue => ({...issue,process})));
    }

    plan(components, process) {
        return ComponentGraph.plan(components, process);
    }
}

module.exports = { ComponentGraph };
