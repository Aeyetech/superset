/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import { CHART_TYPE, TAB_TYPE } from './componentTypes';
import type { DashboardLayout, ActiveTabs } from '../types';

/**
 * Retrieves chart IDs from the dashboard layout, filtered by active tabs.
 * If no active tabs are provided, returns all chart IDs (for dashboards without tabs).
 * 
 * @param layout - The dashboard layout object
 * @param activeTabs - Array of active tab IDs
 * @returns Array of chart IDs that belong to the active tabs
 */
export default function getChartIdsFromActiveTabsLayout(
  layout: DashboardLayout,
  activeTabs?: ActiveTabs,
): number[] {
  const allChartIds: number[] = [];
  const activeTabChartIds: number[] = [];

  // Collect all charts and identify which belong to active tabs
  Object.values(layout).forEach(component => {
    if (
      component &&
      component.type === CHART_TYPE &&
      component.meta &&
      component.meta.chartId
    ) {
      allChartIds.push(component.meta.chartId);

      // If no active tabs or chart's parents include an active tab, include it
      if (
        !activeTabs ||
        activeTabs.length === 0 ||
        component.parents?.some(parentId => activeTabs.includes(parentId))
      ) {
        activeTabChartIds.push(component.meta.chartId);
      }
    }
  });

  // If no active tabs, return all charts (dashboard without tabs)
  if (!activeTabs || activeTabs.length === 0) {
    return allChartIds;
  }

  return activeTabChartIds;
}

/**
 * Retrieves the titles of active tabs from the dashboard layout.
 * 
 * @param layout - The dashboard layout object
 * @param activeTabs - Array of active tab IDs
 * @returns Array of tab titles
 */
export function getActiveTabTitles(
  layout: DashboardLayout,
  activeTabs?: ActiveTabs,
): string[] {
  if (!activeTabs || activeTabs.length === 0) {
    return [];
  }

  const tabTitles: string[] = [];

  activeTabs.forEach(tabId => {
    const tabComponent = layout[tabId];
    if (tabComponent && tabComponent.type === TAB_TYPE) {
      const title = tabComponent.meta?.text || tabComponent.meta?.defaultText || 'Tab';
      tabTitles.push(title);
    }
  });

  return tabTitles;
}

