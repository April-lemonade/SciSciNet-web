// API service for connecting to SciSciNet backend
const API_BASE_URL = 'http://localhost:8000';

export class ApiService {
  static async getCitationNetwork(params = {}) {
    try {
      const queryParams = new URLSearchParams();

      // Set default parameters
      const {
        year_from = 2020,
        year_to = null,
        max_edges = 5000,
        min_degree = 0,
        include_isolated = false
      } = params;

      // Only add year_from if it's not null/undefined (let backend use default or load all)
      if (year_from !== null && year_from !== undefined) {
        queryParams.append('year_from', year_from);
      }
      if (year_to !== null && year_to !== undefined) {
        queryParams.append('year_to', year_to);
      }
      queryParams.append('max_edges', max_edges);
      queryParams.append('min_degree', min_degree);
      queryParams.append('include_isolated', include_isolated);

      const response = await fetch(`${API_BASE_URL}/api/network/citations?${queryParams}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Error fetching citation network:', error);
      throw error;
    }
  }

  static async getCoauthorNetwork(params = {}) {
    try {
      const queryParams = new URLSearchParams();
      const {
        year_from = 2020,
        year_to = null,
        max_edges = 5000,
        min_degree = 0,
        include_isolated = false
      } = params;

      // Only add year_from if it's not null/undefined (let backend use default or load all)
      if (year_from !== null && year_from !== undefined) {
        queryParams.append('year_from', year_from);
      }
      if (year_to !== null && year_to !== undefined) {
        queryParams.append('year_to', year_to);
      }
      queryParams.append('max_edges', max_edges);
      queryParams.append('min_degree', min_degree);
      queryParams.append('include_isolated', include_isolated);

      const response = await fetch(`${API_BASE_URL}/api/network/coauthors?${queryParams}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Error fetching coauthor network:', error);
      throw error;
    }
  }

  static async getPaperDetails(paperId) {
    try {
      const response = await fetch(`${API_BASE_URL}/api/papers/${encodeURIComponent(paperId)}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Error fetching paper details:', error);
      throw error;
    }
  }

  static async getAuthorDetails(authorId) {
    try {
      const response = await fetch(`${API_BASE_URL}/api/authors/${encodeURIComponent(authorId)}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Error fetching author details:', error);
      throw error;
    }
  }

  static async getTimelineData(params = {}) {
    try {
      const queryParams = new URLSearchParams();
      const {
        year_from = 2014,
        year_to = 2024
      } = params;

      queryParams.append('year_from', year_from);
      queryParams.append('year_to', year_to);

      const response = await fetch(`${API_BASE_URL}/api/dashboard/timeline?${queryParams}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Error fetching timeline data:', error);
      throw error;
    }
  }

  static async getPatentHistogramData(params = {}) {
    try {
      const queryParams = new URLSearchParams();
      const {
        year = null,
        year_from = 2014,
        year_to = 2024
      } = params;

      if (year !== null) {
        queryParams.append('year', year);
      }
      queryParams.append('year_from', year_from);
      queryParams.append('year_to', year_to);

      const response = await fetch(`${API_BASE_URL}/api/dashboard/patent-histogram?${queryParams}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error('Error fetching patent histogram data:', error);
      throw error;
    }
  }
}
